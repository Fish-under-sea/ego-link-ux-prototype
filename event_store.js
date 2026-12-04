/** 第 15 周：事件去重与命令有效期
 *
 *  课程口径：
 *   - 同一事件（device + event_id）在去重窗口内重复到达 → 只处理一次，
 *     重复份丢弃但计数留痕（dedup_dropped），不静默；
 *   - 去重必须在任何下游副作用（提醒、记录、推送）之前完成；
 *   - 命令有效期：超过 TTL 未被取走的控制命令作废，不执行（见 server.js cmdQueue）；
 *   - 取消优先级最高：已取消任务的命令即使残留也不执行；
 *   - 补传的观测仍可作为历史记录（数据不丢），但过期控制任务不复活。
 */

'use strict';

module.exports = function createEventStore(deps) {
  const { config, taskLog, broadcast } = deps;

  const EVENTS = [];                 // 已接受的事件（保留最近 N 条）
  const EVENT_KEEP = 200;
  const seen = new Map();            // key -> first_seen_at
  let dedupDropped = 0;
  let accepted = 0;

  const windowMs = () => config.eventDedupWindowMs || 10000;

  function keyOf(device, eventId) { return String(device || '') + '#' + String(eventId || ''); }

  function prune(now) {
    for (const [k, t] of seen) if (now - t > windowMs()) seen.delete(k);
  }

  function publicEvent(e) {
    return {
      event_id: e.event_id, device_id: e.device_id, kind: e.kind,
      observed_at: e.observed_at, received_at: e.received_at,
      duplicate_of: e.duplicate_of || null,
      payload: e.payload || null,
    };
  }

  /** 接收事件；返回 {accepted:true} 或 {duplicate:true}（重复被丢弃） */
  function ingest(body) {
    const deviceId = String(body.device || body.device_id || '');
    const eventId = String(body.event_id || '');
    if (!eventId) return { ok: false, error: '缺少 event_id：事件去重依赖稳定标识' };
    const now = Date.now();
    prune(now);

    const key = keyOf(deviceId, eventId);
    if (seen.has(key)) {
      dedupDropped++;
      if (taskLog) taskLog('event_dedup_dropped', { event_id: eventId, device_id: deviceId, window_ms: windowMs() });
      if (broadcast) broadcast({ type: 'event-dedup', event_id: eventId, device_id: deviceId, dedup_dropped: dedupDropped });
      return { ok: true, duplicate: true, duplicate_of: eventId, dedup_dropped: dedupDropped,
        note: '同一事件在去重窗口内重复到达：已丢弃重复份（计数留痕），不重复触发下游动作。' };
    }
    seen.set(key, now);

    const ev = {
      event_id: eventId,
      device_id: deviceId,
      kind: String(body.kind || 'generic'),
      observed_at: Number(body.observed_at) || now,
      received_at: now,
      payload: body.payload || null,
    };
    EVENTS.push(ev);
    if (EVENTS.length > EVENT_KEEP) EVENTS.shift();
    accepted++;
    if (taskLog) taskLog('event_accepted', { event_id: eventId, device_id: deviceId, kind: ev.kind });
    if (broadcast) broadcast({ type: 'event', event: publicEvent(ev) });
    return { ok: true, duplicate: false, event: publicEvent(ev) };
  }

  function list(deviceId) {
    const items = deviceId ? EVENTS.filter((e) => e.device_id === deviceId) : EVENTS;
    return {
      ok: true,
      window_ms: windowMs(),
      accepted,
      dedup_dropped: dedupDropped,
      events: items.slice(-100).reverse().map(publicEvent),
    };
  }

  return { ingest, list, stats: () => ({ accepted, dedup_dropped: dedupDropped }) };
};