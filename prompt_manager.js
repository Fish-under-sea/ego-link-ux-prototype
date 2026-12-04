/** 第 9 周：视觉事件 → 主动询问（确认 / 忽略 / 冷却）
 *
 *  课程口径：
 *   - 只在必要条件下主动询问（遮挡判定 / 人工纠正为遮挡），正常画面不打扰；
 *   - 用户可确认（触发重拍）、忽略；冷却时间内同类事件不重复询问；
 *   - 用户拒绝后不反复打扰；反馈优先级：主动询问低于用户正在进行的任务。
 *   - 询问不是命令：确认才创建新快照请求，忽略只记录偏好（第 12 周深化）。
 */

'use strict';

module.exports = function createPromptManager(deps) {
  const { config, createSnapshotRequest, taskLog, broadcast, preferenceStore } = deps;

  const PROMPTS = new Map();         // prompt_id -> prompt
  const PROMPT_KEEP = 50;
  let promptCounter = 0;
  let lastPromptAt = 0;              // 最近一次同类询问时间（冷却基准）

  const cooldownMs = () => config.promptCooldownMs || 30000;

  function newPromptId() {
    promptCounter = (promptCounter % 9999) + 1;
    return `ask-${Date.now()}-${String(promptCounter).padStart(4, '0')}`;
  }

  function publicPrompt(p) {
    return {
      prompt_id: p.prompt_id,
      kind: p.kind,                  // retake
      trigger: p.trigger,            // vision_occluded | correction
      analysis_id: p.analysis_id,
      input_request_id: p.input_request_id,
      question: p.question,
      status: p.status,              // pending | confirmed | ignored | expired
      created_at: p.created_at,
      responded_at: p.responded_at || null,
      followup_request_id: p.followup_request_id || null,
      cooldown_ms: cooldownMs(),
    };
  }

  function pushPrompt(p) { if (broadcast) broadcast({ type: 'prompt', prompt: publicPrompt(p) }); }

  /** 视觉判定 / 人工纠正后调用：决定是否发起一次主动询问 */
  function considerAnalysis(analysis, trigger) {
    const label = trigger === 'correction'
      ? (analysis.correction && analysis.correction.corrected_label)
      : (analysis.result && analysis.result.verdict === 'accepted' ? analysis.result.label : null);
    if (label !== 'occluded') return null;

    const now = Date.now();
    // 第 12 周：显式偏好优先（关闭/稍后 → 不打扰），其次冷却
    if (preferenceStore) {
      const allow = preferenceStore.allows('retake_prompt');
      if (!allow.allowed) {
        preferenceStore.countSuppressed(allow.reason);
        if (taskLog) taskLog('prompt_suppressed', { analysis_id: analysis.analysis_id, reason: allow.reason });
        return null;
      }
    }
    if (now - lastPromptAt < cooldownMs()) {
      if (preferenceStore) preferenceStore.countSuppressed('cooldown');
      if (taskLog) taskLog('prompt_suppressed', { analysis_id: analysis.analysis_id, reason: 'cooldown', remaining_ms: cooldownMs() - (now - lastPromptAt) });
      return null;
    }
    const p = {
      prompt_id: newPromptId(),
      kind: 'retake',
      trigger: trigger === 'correction' ? 'correction' : 'vision_occluded',
      analysis_id: analysis.analysis_id,
      input_request_id: analysis.result ? analysis.result.input_request_id : null,
      question: '画面疑似被遮挡，是否重拍一张？',
      status: 'pending',
      created_at: now,
    };
    PROMPTS.set(p.prompt_id, p);
    while (PROMPTS.size > PROMPT_KEEP) PROMPTS.delete(PROMPTS.keys().next().value);
    lastPromptAt = now;
    if (preferenceStore) preferenceStore.countCreated();
    if (taskLog) taskLog('prompt_created', { prompt_id: p.prompt_id, analysis_id: p.analysis_id, trigger: p.trigger });
    pushPrompt(p);
    return p;
  }

  /** 用户回应：confirm → 创建重拍请求；ignore → 记录并进入冷却 */
  function respond(body) {
    const id = String((body && body.prompt_id) || '');
    const p = PROMPTS.get(id);
    if (!p) return { ok: false, error: '询问不存在或已过期：' + id };
    if (p.status !== 'pending') return { ok: false, error: '该询问已处理（' + p.status + '），不能重复回应。' };
    const action = body && body.action;
    if (action === 'confirm') {
      const s = createSnapshotRequest();
      p.status = 'confirmed';
      p.followup_request_id = s.request_id;
      p.responded_at = Date.now();
      if (preferenceStore) preferenceStore.recordFeedback({ action: 'confirm', prompt_id: id, kind: p.kind });
      if (taskLog) taskLog('prompt_confirmed', { prompt_id: id, followup_request_id: s.request_id });
    } else if (action === 'ignore') {
      p.status = 'ignored';
      p.responded_at = Date.now();
      lastPromptAt = Date.now();   // 忽略同样进入冷却：不反复打扰
      if (preferenceStore) preferenceStore.recordFeedback({ action: 'ignore', prompt_id: id, kind: p.kind });
      if (taskLog) taskLog('prompt_ignored', { prompt_id: id });
    } else {
      return { ok: false, error: '无效回应：confirm（重拍）或 ignore（忽略）。' };
    }
    pushPrompt(p);
    return { ok: true, prompt: publicPrompt(p) };
  }

  function listPrompts(n = 20) {
    return [...PROMPTS.values()].slice(-n).reverse().map(publicPrompt);
  }

  function pendingPrompts() {
    return [...PROMPTS.values()].filter((p) => p.status === 'pending').map(publicPrompt);
  }

  return { considerAnalysis, respond, listPrompts, pendingPrompts };
};