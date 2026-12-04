/** 第 17 周：可迁移的「确认 / 取消 / 冷却」模块（个人项目复用件）
 *
 *  设计目标：把主项目里验证过的交互机制抽出来，做到【零依赖、零框架、可换场景】。
 *  主项目里它由视觉遮挡事件驱动（vision → prompt_manager）；本模块不引用视觉、
 *  不引用服务端，驱动方只提供 question 与回调，因此可以迁到任何个人项目。
 *
 *  用法：
 *    const flow = createConfirmCancel({
 *      cooldownMs: 30000,
 *      ttlMs: 60000,
 *      onConfirm: (req) => startFan(),        // 用户确认后执行的动作
 *      onIgnore:  (req) => {},                // 可选：记录用户拒绝
 *      prefs: { allows, countCreated, countSuppressed, recordFeedback },  // 可选：接主项目偏好存储
 *    });
 *    const p = flow.request({ question: '温度偏高，是否开启风扇？', trigger: 'temp_high', key: 'fan_prompt' });
 *    flow.respond(p.prompt_id, 'confirm');   // 或 'ignore'
 *
 *  语义（与主项目一致，测试已覆盖）：
 *   - 同一 key 冷却期内不重复打扰；用户忽略后进入冷却；
 *   - 偏好关闭 / 稍后未到期 → 不询问（如果需要，可由 prefs 提供）；
 *   - 待回应询问超过 ttlMs 自动过期，过期后回应返回错误，不执行动作；
 *   - 重复确认不重复执行（幂等）。
 */

'use strict';

function createConfirmCancel(options) {
  const opt = options || {};
  const now = opt.now || (() => Date.now());
  const cooldownMs = typeof opt.cooldownMs === 'number' ? opt.cooldownMs : 30000;
  const ttlMs = typeof opt.ttlMs === 'number' ? opt.ttlMs : 60000;
  const maxKeep = typeof opt.maxKeep === 'number' ? opt.maxKeep : 50;
  const prefs = opt.prefs || null;

  const prompts = new Map();
  const lastAskedAt = new Map();     // key -> 最近一次询问时间（冷却基准）
  let counter = 0;

  function newId() {
    counter = (counter % 9999) + 1;
    return 'ask-' + now() + '-' + String(counter).padStart(4, '0');
  }

  function isCoolingDown(key) {
    const t = lastAskedAt.get(key);
    return t != null && now() - t < cooldownMs;
  }

  function expireOld() {
    for (const p of prompts.values()) {
      if (p.status === 'pending' && now() - p.created_at > ttlMs) {
        p.status = 'expired';
        p.responded_at = now();
      }
    }
  }

  /** 发起一次询问；被抑制时返回 null（调用方据此不作打扰） */
  function request(req) {
    const r = req || {};
    const key = String(r.key || r.trigger || 'default');
    expireOld();

    if (prefs && typeof prefs.allows === 'function') {
      const allow = prefs.allows(key);
      if (allow && allow.allowed === false) {
        if (prefs.countSuppressed) prefs.countSuppressed(allow.reason || 'pref');
        return null;
      }
    }
    if (isCoolingDown(key)) {
      if (prefs && prefs.countSuppressed) prefs.countSuppressed('cooldown');
      return null;
    }

    const p = {
      prompt_id: newId(),
      key,
      question: String(r.question || '是否继续？'),
      trigger: String(r.trigger || key),
      meta: r.meta || null,
      status: 'pending',
      created_at: now(),
      responded_at: null,
      followup: null,
    };
    prompts.set(p.prompt_id, p);
    while (prompts.size > maxKeep) prompts.delete(prompts.keys().next().value);
    lastAskedAt.set(key, p.created_at);
    if (prefs && prefs.countCreated) prefs.countCreated();
    if (typeof opt.onAsk === 'function') opt.onAsk(p);
    return p;
  }

  /** 回应：confirm 执行动作（一次），ignore 只记录；重复回应或过期回应返回 ok:false */
  function respond(promptId, action) {
    expireOld();
    const p = prompts.get(String(promptId));
    if (!p) return { ok: false, error: '询问不存在：' + promptId };
    if (p.status !== 'pending') return { ok: false, error: '该询问已处理（' + p.status + '），不会重复执行。' };
    if (action === 'confirm') {
      p.status = 'confirmed';
      p.responded_at = now();
      if (prefs && prefs.recordFeedback) prefs.recordFeedback({ action: 'confirm', key: p.key, prompt_id: p.prompt_id });
      const followup = typeof opt.onConfirm === 'function' ? opt.onConfirm(p) : null;
      p.followup = followup === undefined ? null : followup;
      return { ok: true, prompt: p };
    }
    if (action === 'ignore') {
      p.status = 'ignored';
      p.responded_at = now();
      lastAskedAt.set(p.key, p.responded_at);   // 忽略后重新计时：不反复打扰
      if (prefs && prefs.recordFeedback) prefs.recordFeedback({ action: 'ignore', key: p.key, prompt_id: p.prompt_id });
      if (typeof opt.onIgnore === 'function') opt.onIgnore(p);
      return { ok: true, prompt: p };
    }
    return { ok: false, error: '无效动作：confirm | ignore' };
  }

  function get(id) { return prompts.get(String(id)) || null; }
  function list(n) { return [...prompts.values()].slice(-(n || 20)); }
  function pending() { expireOld(); return [...prompts.values()].filter((p) => p.status === 'pending'); }

  return { request, respond, get, list, pending, expireOld,
    config: { cooldownMs, ttlMs } };
}

module.exports = { createConfirmCancel };