/** 第 14 周：离线告知与恢复补传（发件箱语义）
 *
 *  课程口径：
 *   - 四态：在线 / 待发送(pending) / 已接收(received) / 失败(failed)；
 *   - 本地缓存 ≠ 远端已收：pending 明确显示「本地已保存、远端待接收」；
 *   - 恢复后补传保留【原观测时间】，另记补传时间；补传是历史记录，不冒充实时；
 *   - 队列满如实拒绝并告警，不静默丢弃；失败受控重试；
 *   - 原始观测保留策略与控制命令有效期区分（命令过期见第 15 周）。
 *
 *  本模块模拟「板端/近端发件箱 → 服务端」的补传语义（服务端视角）；
 *  真实板端缓存由端侧课主责，这里提供协议与状态对照，断网注入明确标注。
 */

'use strict';

module.exports = function createOutbox(deps) {
  const { config, appendRecord, sourceTracker, taskLog, broadcast, state } = deps;

  let online = true;
  let failNext = 0;                  // 受控失败注入（测试用，明确标注）
  let overflowCount = 0;
  let itemCounter = 0;
  const items = new Map();           // id -> item
  const ITEM_KEEP = 100;
  let retryTimer = null;

  // 注意：0 是合法上限（用于验证「队列满」），不能写成 `|| 200`
  const maxItems = () => (typeof config.outboxMax === 'number' ? config.outboxMax : 200);
  const retryMs = () => config.outboxRetryMs || 2000;

  function counts() {
    const c = { pending: 0, received: 0, failed: 0 };
    for (const it of items.values()) if (c[it.state] !== undefined) c[it.state]++;
    return c;
  }

  function publicItem(it) {
    return {
      id: it.id, device: it.device, state: it.state,
      observed_at: it.observed_at, created_at: it.created_at,
      sent_at: it.sent_at || null, received_at: it.received_at || null,
      attempts: it.attempts, error: it.error || null,
      fields: it.fields,
    };
  }

  function push() {
    if (broadcast) broadcast({ type: 'outbox', online, counts: counts(), overflow_count: overflowCount });
  }

  function linkStatus() {
    return {
      ok: true, online,
      note: online ? '链路在线：本地保存即时送达远端。' : '离线/断网：操作已在本地记录，远端尚未收到；恢复后自动补传（保留原观测时间）。',
      counts: counts(), overflow_count: overflowCount,
      simulated: true,   // 课堂注入的链路状态；真实断网在实物上验证
    };
  }

  function setLink(body) {
    online = body.online !== false;
    if (typeof body.failNext === 'number') failNext = Math.max(0, Math.min(10, body.failNext));
    if (taskLog) taskLog('link_change', { online, failNext });
    push();
    if (online) scheduleFlush();
    return { ok: true, online };
  }

  /** 本地保存一条观测（离线时 pending；在线时立即尝试发送） */
  function enqueue(body) {
    const pendingCount = counts().pending;
    if (pendingCount >= maxItems()) {
      overflowCount++;
      if (taskLog) taskLog('outbox_overflow', { pending: pendingCount, max: maxItems() });
      push();
      return { ok: false, error: '本地队列已满（上限 ' + maxItems() + ' 条）：本条未保存，请清理或等待补传。不静默丢弃。', overflow_count: overflowCount };
    }
    const it = {
      id: 'ob-' + Date.now() + '-' + (++itemCounter),
      device: String(body.device || state.deviceId || ''),
      state: 'pending',
      observed_at: Number(body.observed_at) || Date.now(),
      created_at: Date.now(),
      attempts: 0,
      fields: body.fields || {},
    };
    items.set(it.id, it);
    while (items.size > ITEM_KEEP) {
      const oldest = items.keys().next().value;
      if (items.get(oldest).state === 'pending') break;   // 不丢未发送的
      items.delete(oldest);
    }
    if (taskLog) taskLog('outbox_enqueued', { id: it.id, observed_at: it.observed_at, online });
    push();
    if (online) scheduleFlush();
    return {
      ok: true, item: publicItem(it),
      note: online ? '已本地保存，正在发送远端。' : '本地已保存、远端待接收（离线）：恢复后自动补传，保留原观测时间。',
    };
  }

  /** 发送一条：成功 → received 并按补传语义落盘；失败 → failed */
  function deliver(it) {
    it.attempts++;
    it.sent_at = Date.now();
    if (!online || failNext > 0) {
      if (failNext > 0) failNext--;
      it.state = 'failed';
      it.error = online ? '受控失败注入（测试）' : '链路离线';
      if (taskLog) taskLog('outbox_failed', { id: it.id, attempts: it.attempts, error: it.error });
      push();
      return;
    }
    // 送达：按原观测时间落盘为历史记录（backfill），不刷新当前实时状态
    const recvTs = Date.now();
    appendRecord({
      seq: null,
      recv_ts: recvTs,
      recv_iso: new Date(recvTs).toISOString(),
      device_id: it.device,
      transport: 'outbox-backfill',
      board_ts: it.observed_at,
      board_iso: new Date(it.observed_at).toISOString(),
      skew_ms: it.observed_at - recvTs,
      fields: it.fields,
      backfill: true,
      outbox_id: it.id,
    });
    if (sourceTracker) sourceTracker.onImuFrame({ boardTs: it.observed_at, recvTs, fields: it.fields, backfill: true });
    it.state = 'received';
    it.received_at = recvTs;
    it.error = null;
    if (taskLog) taskLog('outbox_received', { id: it.id, observed_at: it.observed_at, sent_at: it.sent_at, delay_ms: recvTs - it.observed_at });
    push();
  }

  function scheduleFlush() {
    if (retryTimer) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      flush();
    }, 100);
  }

  /** 补传所有 pending / failed（受控重试：每次最多 3 次尝试后停止自动重试） */
  function flush() {
    if (!online) return;
    for (const it of items.values()) {
      if (it.state === 'pending') deliver(it);
      else if (it.state === 'failed' && it.attempts < 3) deliver(it);
    }
    // 仍有失败且未超重试上限 → 定时受控重试
    const stillFailed = [...items.values()].some((it) => it.state === 'failed' && it.attempts < 3);
    if (stillFailed && online) {
      retryTimer = setTimeout(() => { retryTimer = null; flush(); }, retryMs());
    }
  }

  function retry(body) {
    const it = items.get(String(body.id || ''));
    if (!it) return { ok: false, error: '条目不存在：' + body.id };
    if (it.state === 'received') return { ok: false, error: '该条目已送达，无需重试。' };
    it.state = 'pending';
    it.error = null;
    deliver(it);
    return { ok: true, item: publicItem(it) };
  }

  function list() {
    return { ok: true, online, counts: counts(), overflow_count: overflowCount, items: [...items.values()].map(publicItem).reverse() };
  }

  /** 清空条目。默认只清已送达/失败（保留 pending）；
   *  all=true 时连 pending 一起清（用户显式丢弃，留痕，不静默）。 */
  function clear(body) {
    const all = !!(body && body.all);
    let removed = 0;
    for (const [id, it] of [...items.entries()]) {
      if (all || it.state !== 'pending') { items.delete(id); removed++; }
    }
    if (taskLog) taskLog('outbox_cleared', { removed, all });
    push();
    return { ok: true, removed, counts: counts() };
  }

  return { setLink, linkStatus, enqueue, retry, list, clear, flush };
};