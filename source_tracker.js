/** 第 10 周：多源观测与当前状态（观测 ≠ 状态）
 *
 *  课程口径：
 *   - 各传感源异步独立采集，按观测时间与有效性关联，不要求同一时刻采样；
 *   - 区分 未尝试(not_attempted) / 失败(failed) / 成功(fresh) / 陈旧(stale) / 无有效解(no_fix)；
 *   - GNSS 无有效解 ≠ 模块故障；历史位置保留时间与来源，不冒充当前定位；
 *   - 补传观测按原观测时间解释为历史记录，不刷新当前状态；
 *   - 无证据不补造数据；缺失源明确标注。
 */

'use strict';

const SOURCES = ['imu', 'gnss', 'network', 'vision'];

module.exports = function createSourceTracker(deps) {
  const { config, taskLog, broadcast } = deps;

  const freshMs = (src) => (config.sourceFreshMs && config.sourceFreshMs[src]) || 5000;

  const track = {};
  for (const s of SOURCES) {
    track[s] = {
      source: s,
      state: 'not_attempted',      // not_attempted | fresh | stale | no_fix | failed
      observed_at: null,           // 最近一次有效观测的板端时间
      received_at: null,           // 服务端接收时间
      last_value: null,            // 最后一次有效值（保留，不清空）
      last_observed_at: null,      // 最后有效值的观测时间（no_fix 时仍可回看）
      error: null,
      note: null,
      backfill_count: 0,
      attempts: 0,
      source_kind: 'live',         // live | replay | synthetic（来源如实标注）
    };
  }

  function publicSource(s) {
    const now = Date.now();
    return {
      source: s.source,
      state: s.state,
      observed_at: s.observed_at,
      received_at: s.received_at,
      age_ms: s.observed_at ? now - s.observed_at : null,
      fresh_ms: freshMs(s.source),
      last_value: s.last_value,
      last_observed_at: s.last_observed_at,
      error: s.error,
      note: s.note,
      backfill_count: s.backfill_count,
      attempts: s.attempts,
      source_kind: s.source_kind,
    };
  }

  function push() { if (broadcast) broadcast({ type: 'sources', sources: allSources() }); }

  function allSources() {
    const out = {};
    for (const s of SOURCES) out[s] = publicSource(track[s]);
    return out;
  }

  /** 重算新鲜度（定时器调用）：fresh 超龄 → stale（保留值与时间，不判故障） */
  function tick() {
    let changed = false;
    for (const s of SOURCES) {
      const t = track[s];
      if (t.state === 'fresh' && t.observed_at && Date.now() - t.observed_at > freshMs(s)) {
        t.state = 'stale';
        t.note = '数据未更新：保留最后一次成功观测的值与原时间。陈旧≠设备故障。';
        changed = true;
      }
    }
    if (changed) push();
  }

  /** IMU 数据帧（handleLine 调用）：真实观测 → fresh；补传 → 只记历史 */
  function onImuFrame({ boardTs, recvTs, fields, backfill, sourceKind }) {
    const t = track.imu;
    t.attempts++;
    if (sourceKind) t.source_kind = sourceKind;
    if (backfill) {
      // 补传：按原观测时间记为历史记录，不刷新当前状态
      t.backfill_count++;
      if (taskLog) taskLog('source_backfill', { source: 'imu', board_ts: boardTs, recv_ts: recvTs });
      push();
      return;
    }
    t.observed_at = boardTs || recvTs;
    t.received_at = recvTs;
    t.last_value = fields;
    t.last_observed_at = t.observed_at;
    t.state = 'fresh';
    t.error = null;
    t.note = null;
    push();
  }

  /** 通用源事件（/api/source-event）：gnss / network / vision */
  function onSourceEvent(body) {
    const src = String(body.source || '');
    if (!SOURCES.includes(src) || src === 'imu') return { ok: false, error: '未知源或 imu 请走数据帧：' + src };
    const t = track[src];
    t.attempts++;
    const status = String(body.status || '');
    const observedAt = Number(body.observed_at) || Date.now();
    if (body.source_kind) t.source_kind = String(body.source_kind);

    if (status === 'ok') {
      const value = {};
      for (const k of ['lat', 'lon', 'rssi', 'label', 'score', 'speed', 'fix_quality']) {
        if (body[k] !== undefined) value[k] = body[k];
      }
      t.observed_at = observedAt;
      t.received_at = Date.now();
      t.last_value = Object.keys(value).length ? value : (body.value || null);
      t.last_observed_at = observedAt;
      t.state = Date.now() - observedAt > freshMs(src) ? 'stale' : 'fresh';
      t.error = null;
      t.note = body.note || null;
    } else if (status === 'no_fix') {
      // 无有效解 ≠ 故障：保留最后有效值与时间，说明本次不足
      t.state = 'no_fix';
      t.observed_at = observedAt;
      t.received_at = Date.now();
      t.error = null;
      t.note = '本次无有效解（no_fix）：不代表模块故障。' +
        (t.last_value ? '保留最后有效值及其观测时间，不冒充当前。' : '尚无历史有效值，不补造。');
    } else if (status === 'error') {
      t.state = 'failed';
      t.error = String(body.error || 'unknown_error');
      t.received_at = Date.now();
      t.note = '采集失败（与 no_fix 区分）：' + t.error;
    } else {
      return { ok: false, error: '无效 status：ok | no_fix | error' };
    }
    if (taskLog) taskLog('source_event', { source: src, status, state: t.state });
    push();
    return { ok: true, source: publicSource(t) };
  }

  /** 视觉分析完成（第 8 周联动）：vision 源状态 */
  function onVisionAnalyzed(analysis) {
    const t = track.vision;
    t.attempts++;
    const r = analysis.result || {};
    if (r.verdict === 'accepted' || r.verdict === 'rejected') {
      t.observed_at = analysis.created_at;
      t.received_at = analysis.created_at;
      t.last_value = { label: r.label, score: r.score, verdict: r.verdict };
      t.last_observed_at = r.input_board_ts || analysis.created_at;
      t.state = 'fresh';
      t.error = null;
      t.note = '模型判断（未经校准分数），非现实事实。';
    } else {
      t.state = 'failed';
      t.error = r.verdict;
      t.note = '视觉推理不可用/失败/未知：' + r.verdict;
    }
    push();
  }

  return { onImuFrame, onSourceEvent, onVisionAnalyzed, tick, allSources, SOURCES };
};