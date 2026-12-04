/** 第 8 周：视觉推理结果 → 可理解反馈
 *
 *  课程口径：
 *   - 保底任务：画面可用性 / 遮挡识别（usable | occluded）；场景粗分类为拓展。
 *   - 接入真实模型：服务端适配槽（EYE_VISION_BASE_URL/KEY/MODEL），密钥只留服务端；
 *     未配置时如实返回 unavailable，绝不拿启发式预检冒充模型推理。
 *   - 分数语义：score_type=raw_unclibrated —— 未经校准的模型分数，
 *     不表述为「正确率」或人身风险概率；低分拒识（rejectBelow），不下确定结论。
 *   - 人工纠正：保留原结果 + 纠正记录（原结果不可改写），输入—结果—反馈一一对应。
 *   - 场景类别不转换为精确位置或人身安全判断。
 */

'use strict';

module.exports = function createVisionAnalyzer(deps) {
  const { config, getSnapshot, readSnapshotImage, taskLog, broadcast, onAnalyzed } = deps;

  const ANALYSES = new Map();        // analysis_id -> analysis
  const ANALYSIS_KEEP = 50;
  let analysisCounter = 0;

  const rejectBelow = () => (typeof config.visionRejectBelow === 'number' ? config.visionRejectBelow : 0.6);
  const timeoutMs = () => config.visionTimeoutMs || 10000;
  const LABELS = ['usable', 'occluded'];   // 保底任务标签集；拓展标签需模型课登记

  function configured() {
    return !!(process.env.EYE_VISION_BASE_URL && process.env.EYE_VISION_API_KEY);
  }

  function newAnalysisId() {
    analysisCounter = (analysisCounter % 9999) + 1;
    return `vis-${Date.now()}-${String(analysisCounter).padStart(4, '0')}`;
  }

  /* ---------- 模型适配槽：POST {image_b64} → {label, score, model_version} ---------- */
  async function callModel(buf) {
    const base = process.env.EYE_VISION_BASE_URL.replace(/\/$/, '');
    const key = process.env.EYE_VISION_API_KEY;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs());
    try {
      const res = await fetch(base + '/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
        signal: ctrl.signal,
        body: JSON.stringify({ image_b64: buf.toString('base64'), task: 'usability' }),
      });
      if (!res.ok) throw new Error('vision http ' + res.status);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  /** 结构化解析：只接受登记过的标签与 [0,1] 分数；异常结构 → unknown，不伪造 */
  function parseResult(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const label = typeof raw.label === 'string' ? raw.label : null;
    const score = typeof raw.score === 'number' && raw.score >= 0 && raw.score <= 1 ? raw.score : null;
    if (!label || !LABELS.includes(label) || score === null) return null;
    return { label, score, model_version: String(raw.model_version || 'unknown') };
  }

  function feedbackFor(verdict, label, score) {
    switch (verdict) {
      case 'accepted':
        return label === 'usable'
          ? '模型判断：画面可用（标签 usable，原始分数 ' + score + '）。注意：这是未经校准的模型分数，不能当作现实中的正确概率。'
          : '模型判断：镜头疑似被遮挡（标签 occluded，原始分数 ' + score + '）。建议移开遮挡物后重新采集；这是模型预测，不是对人身安全的判断。';
      case 'rejected':
        return '模型分数较低（' + score + ' < ' + rejectBelow() + '），本次判断不确定（拒识）。建议重新采集一张；系统不会基于低分结果下确定结论。';
      case 'unknown':
        return '模型返回的结构无法解析（缺少合法标签或分数）。本次没有可信判断，不伪造标签；可重新采集或联系教师检查模型服务。';
      case 'failed':
        return '视觉模型服务调用失败，本次没有推理结果。可重试或重新采集；不以旧结果冒充本次判断。';
      case 'unavailable':
        return '服务端未配置授权视觉模型，本次没有模型推理。快照页的可用性预检只是启发式（字节量），不能当作模型判断。';
      default:
        return '未知状态。';
    }
  }

  function publicAnalysis(a) {
    return {
      analysis_id: a.analysis_id,
      created_at: a.created_at,
      result: a.result,
      reply: a.reply,
      correction: a.correction || null,
    };
  }

  function pushAnalysis(a) { if (broadcast) broadcast({ type: 'vision', analysis: publicAnalysis(a) }); }

  /* ---------- 入口：对一张快照做推理 ---------- */
  async function analyze(body) {
    const rid = String((body && body.request_id) || '');
    const snap = getSnapshot ? getSnapshot(rid) : null;
    if (!snap) return { ok: false, error: '快照不存在或已按保留策略清除：' + rid };
    const buf = readSnapshotImage ? readSnapshotImage(rid) : null;
    if (!buf) return { ok: false, error: '该快照的图像字节已清除，无法推理。请重新采集。' };

    const a = {
      analysis_id: newAnalysisId(),
      created_at: Date.now(),
      result: {
        task: 'usability',
        input_request_id: rid,
        input_source: snap.source || 'live',
        input_board_ts: snap.board_ts || null,
        location: 'server',
        label: null, score: null, score_type: 'raw_unclibrated',
        model_version: null, verdict: null,
      },
      correction: null,
    };

    if (!configured()) {
      a.result.verdict = 'unavailable';
      a.result.location = 'none';
      a.reply = feedbackFor('unavailable');
    } else {
      let raw = null;
      try {
        raw = await callModel(buf);
      } catch (e) {
        a.result.verdict = 'failed';
        a.result.error = String(e.message || e);
        a.reply = feedbackFor('failed');
      }
      if (a.result.verdict !== 'failed') {
        const parsed = parseResult(raw);
        if (!parsed) {
          a.result.verdict = 'unknown';
          a.result.raw_response = raw;   // 原始响应留档，便于排查模型接口
          a.reply = feedbackFor('unknown');
        } else {
          a.result.label = parsed.label;
          a.result.score = parsed.score;
          a.result.model_version = parsed.model_version;
          a.result.verdict = parsed.score < rejectBelow() ? 'rejected' : 'accepted';
          a.reply = feedbackFor(a.result.verdict, parsed.label, parsed.score);
        }
      }
    }

    ANALYSES.set(a.analysis_id, a);
    while (ANALYSES.size > ANALYSIS_KEEP) ANALYSES.delete(ANALYSES.keys().next().value);
    if (taskLog) taskLog('vision_analyzed', { analysis_id: a.analysis_id, request_id: rid, verdict: a.result.verdict, label: a.result.label, score: a.result.score });
    pushAnalysis(a);
    if (onAnalyzed) onAnalyzed(a, 'vision');
    return { ok: true, result: a.result, reply: a.reply, analysis_id: a.analysis_id };
  }

  /* ---------- 人工纠正：原结果保留，纠正记录追加 ---------- */
  function correct(body) {
    const id = String((body && body.analysis_id) || '');
    const a = ANALYSES.get(id);
    if (!a) return { ok: false, error: '分析记录不存在：' + id };
    const label = String((body && body.corrected_label) || '');
    if (!LABELS.includes(label)) return { ok: false, error: '纠正标签必须是登记过的标签之一：' + LABELS.join(' | ') };
    a.correction = {
      corrected_label: label,
      note: String((body && body.note) || '').slice(0, 200),
      corrected_at: Date.now(),
      by: 'user',
    };
    a.reply = '已记录人工纠正：实际为「' + (label === 'usable' ? '画面可用' : '镜头遮挡') + '」。' +
      '原模型结果（' + (a.result.label || '无') + '，分数 ' + (a.result.score ?? '无') + '）保留不改写，用于失败样例对照。';
    if (taskLog) taskLog('vision_corrected', { analysis_id: id, from: a.result.label, to: label });
    pushAnalysis(a);
    if (onAnalyzed) onAnalyzed(a, 'correction');
    return { ok: true, analysis: publicAnalysis(a) };
  }

  function getAnalysis(id) { return ANALYSES.get(id) || null; }

  function listAnalyses(requestId, n = 30) {
    let items = [...ANALYSES.values()];
    if (requestId) items = items.filter((a) => a.result.input_request_id === requestId);
    return items.slice(-n).reverse().map(publicAnalysis);
  }

  return { analyze, correct, getAnalysis, listAnalyses, configured };
};