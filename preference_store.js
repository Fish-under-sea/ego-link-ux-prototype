/** 第 12 周：用户纠错影响后续提醒（显式偏好 + 版本回退）
 *
 *  课程口径：
 *   - 五种有限反馈：确认 / 纠正 / 忽略 / 稍后 / 恢复默认；
 *   - 反馈改变的是【显式规则/偏好】，不是在线学习——不宣称模型被训练；
 *   - 偏好带版本与变更历史，可回退到任意历史版本；
 *   - 同一事件重放不重复提醒（冷却 + 偏好双重抑制）；
 *   - 用户能查看并清除本轮偏好；前后对照计数留痕。
 */

'use strict';

const DEFAULTS = { retake_prompt: true };

module.exports = function createPreferenceStore(deps) {
  const { config, taskLog, broadcast } = deps;

  let prefs = Object.assign({}, DEFAULTS);
  let version = 1;
  const history = [{ version: 1, at: Date.now(), prefs: Object.assign({}, prefs), reason: 'default' }];
  const feedback = [];               // 用户显式反馈记录（可清除）
  const snoozeUntil = {};            // key -> 时间戳（稍后）
  const stats = { prompts_created: 0, prompts_suppressed: 0 };
  const HISTORY_KEEP = 30;
  const FEEDBACK_KEEP = 100;

  function push() { if (broadcast) broadcast({ type: 'preferences', preferences: prefs, version }); }

  function snapshot(reason) {
    history.push({ version, at: Date.now(), prefs: Object.assign({}, prefs), reason: reason || 'change' });
    if (history.length > HISTORY_KEEP) history.shift();
  }

  /** 提醒是否被偏好允许（询问管理器调用） */
  function allows(key) {
    if (snoozeUntil[key] && Date.now() < snoozeUntil[key]) {
      return { allowed: false, reason: 'snoozed', until: snoozeUntil[key] };
    }
    if (prefs[key] === false) return { allowed: false, reason: 'disabled' };
    return { allowed: true };
  }

  function countCreated() { stats.prompts_created++; }
  function countSuppressed(reason) { stats.prompts_suppressed++; if (taskLog) taskLog('preference_suppressed', { reason }); }

  /** 记录用户显式反馈（忽略/确认/纠正等） */
  function recordFeedback(entry) {
    feedback.push(Object.assign({ at: Date.now() }, entry));
    if (feedback.length > FEEDBACK_KEEP) feedback.shift();
    if (taskLog) taskLog('preference_feedback', entry);
  }

  /* ---------- 管理入口 ---------- */
  function get() {
    return {
      ok: true, preferences: Object.assign({}, prefs), version,
      defaults: Object.assign({}, DEFAULTS),
      snooze_until: Object.assign({}, snoozeUntil),
      feedback: feedback.slice().reverse(),
      history: history.slice().reverse(),
    };
  }

  function apply(body) {
    const action = String((body && body.action) || '');
    if (action === 'set') {
      const key = String(body.key || '');
      if (!(key in DEFAULTS)) return { ok: false, error: '未知偏好项：' + key };
      prefs[key] = !!body.value;
      version++;
      snapshot(body.reason || 'set:' + key);
      if (taskLog) taskLog('preference_set', { key, value: prefs[key], version });
      push();
      return { ok: true, preferences: Object.assign({}, prefs), version };
    }
    if (action === 'snooze') {
      const key = String(body.key || '');
      if (!(key in DEFAULTS)) return { ok: false, error: '未知偏好项：' + key };
      const ms = Math.min(3600000, Math.max(1000, Number(body.ms) || 60000));
      snoozeUntil[key] = Date.now() + ms;
      version++;
      snapshot('snooze:' + key + ':' + ms);
      recordFeedback({ action: 'snooze', key, ms });
      push();
      return { ok: true, preferences: Object.assign({}, prefs), version, snooze_until: snoozeUntil[key] };
    }
    if (action === 'reset') {
      prefs = Object.assign({}, DEFAULTS);
      for (const k of Object.keys(snoozeUntil)) delete snoozeUntil[k];
      version++;
      snapshot('reset-to-default');
      recordFeedback({ action: 'reset' });
      push();
      return { ok: true, preferences: Object.assign({}, prefs), version, history: history.slice().reverse() };
    }
    if (action === 'rollback') {
      const v = Number(body.version);
      const h = history.find((x) => x.version === v);
      if (!h) return { ok: false, error: '历史版本不存在：' + v };
      prefs = Object.assign({}, h.prefs);
      version++;
      snapshot('rollback-to-v' + v);
      recordFeedback({ action: 'rollback', to_version: v });
      push();
      return { ok: true, preferences: Object.assign({}, prefs), version, rolled_back_to: v };
    }
    if (action === 'clear_feedback') {
      feedback.length = 0;
      if (taskLog) taskLog('preference_feedback_cleared', {});
      return { ok: true, feedback: [] };
    }
    return { ok: false, error: '无效 action：set | snooze | reset | rollback | clear_feedback' };
  }

  function getStats() {
    return Object.assign({ ok: true }, stats, { feedback_count: feedback.length, version });
  }

  return { allows, countCreated, countSuppressed, recordFeedback, get, apply, getStats };
};