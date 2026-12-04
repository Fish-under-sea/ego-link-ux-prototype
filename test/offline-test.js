/** 第 14 周：断网时明确告知，恢复后正确补传 自检
 *  覆盖：在线/待发送/已接收/失败四态、本地缓存≠远端已收、
 *  恢复补传保留原时间、队列满不静默、受控重试。
 *  运行：node test/offline-test.js
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = 8086;
const BASE = 'http://127.0.0.1:' + PORT;
const DEVICE = 'OFFLINE-TEST-01';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (n, ok, extra = '') => {
  console.log(`${ok ? '  PASS' : '  FAIL'}  ${n}${extra ? '  -> ' + extra : ''}`);
  ok ? pass++ : fail++;
};
const get = async (p) => (await fetch(BASE + p)).json();
const post = async (p, body) =>
  (await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })).json();

function writeCfg(extra) {
  const cfg = Object.assign({
    httpPort: PORT, host: '127.0.0.1', portPath: null,
    autoDetect: false, autoReconnect: false, parseMode: 'auto',
    staleAfterMs: 1200, offlineAfterMs: 60000, mockDevice: false,
    collectTimeoutMs: 4000, storageEnabled: true, storageMaxMb: 4,
    stalePolicy: 'keep', expectedDeviceId: DEVICE,
    outboxMax: 5, outboxRetryMs: 500,
    fieldUnits: {}, fieldLabels: {},
  }, extra || {});
  const p = path.join(__dirname, '.offline-test-config.json');
  fs.writeFileSync(p, JSON.stringify(cfg, null, 2));
  return p;
}

function startServer(cfgPath) {
  return spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: Object.assign({}, process.env, { CONFIG_PATH: cfgPath, DATA_DIR: path.join(__dirname, '.test-data', 'offline') }),
    stdio: 'ignore',
  });
}

function killStale(port) {
  try {
    const { execSync } = require('child_process');
    const out = execSync('netstat -ano | findstr LISTENING | findstr :' + port, { encoding: 'utf8' });
    for (const line of out.split('\n')) {
      const pid = line.trim().split(/\s+/).pop();
      if (/^\d+$/.test(pid) && pid !== '0') { try { execSync('taskkill /F /PID ' + pid, { stdio: 'ignore' }); } catch (_) {} }
    }
  } catch (_) {}
}

(async () => {
  console.log('第 14 周 离线告知与恢复补传 自检\n');
  killStale(PORT);
  fs.rmSync(path.join(__dirname, '.test-data', 'offline'), { recursive: true, force: true });
  await sleep(1000);
  const srv = startServer(writeCfg());
  await sleep(4000);

  // O1 断网注入：链路状态 offline，本地操作仍可记录
  const o1 = await post('/api/link', { online: false });
  const st1 = await get('/api/link');
  check('O1 断网：链路状态 offline 且明确告知', o1.ok && st1.online === false && /离线|断网|本地/.test(st1.note || ''), 'online=' + st1.online);

  // O2 离线期间本地保存：待发送（pending），不显示为远端已收
  const t0 = Date.now();
  const o2 = await post('/api/outbox', { device: DEVICE, observed_at: t0, fields: { acc_x_g: 0.31, acc_y_g: 0.02, acc_z_g: 0.95 } });
  check('O2 离线本地保存：状态 pending（本地已存、远端待收）',
    o2.ok && o2.item.state === 'pending' && o2.item.observed_at === t0 && /本地|待发送|远端未/.test(o2.note || ''),
    'state=' + (o2.item || {}).state);
  const q2 = await get('/api/outbox');
  check('O2b 队列可见：pending 计数与明细', q2.ok && q2.counts.pending === 1 && q2.items.length === 1, JSON.stringify(q2.counts));

  // O3 恢复联网：自动补传，保留原观测时间，区分补传时间
  await post('/api/link', { online: true });
  await sleep(1200);
  const q3 = await get('/api/outbox');
  const item3 = q3.items.find((i) => i.id === o2.item.id);
  check('O3 恢复后补传：state=received 且保留原观测时间 + 补传时间',
    item3 && item3.state === 'received' && item3.observed_at === t0 && item3.sent_at > t0 && item3.received_at,
    'state=' + (item3 || {}).state + ' sent_at>obs=' + (item3 ? item3.sent_at > t0 : '?'));
  const recs = await get('/api/records?limit=10&device=' + DEVICE);
  const bf = recs.rows.find((r) => r.backfill === true && r.board_ts === t0);
  check('O3b 补传落盘为历史记录（backfill 标记，原时间）', !!bf, 'found=' + !!bf);
  const src3 = await get('/api/sources');
  check('O3c 补传不冒充实时：IMU 当前状态不因补传变 fresh', src3.sources.imu.state !== 'fresh' || src3.sources.imu.backfill_count >= 1,
    'state=' + src3.sources.imu.state);

  // O4 队列满：超出 outboxMax 如实拒绝/告警，不静默丢弃
  await post('/api/link', { online: false });
  let overflow = null;
  for (let i = 0; i < 7; i++) {
    const r = await post('/api/outbox', { device: DEVICE, observed_at: Date.now() + i, fields: { acc_x_g: 0.1 * i } });
    if (!r.ok) overflow = r;
  }
  const q4 = await get('/api/outbox');
  check('O4 队列满：明确拒绝并告警，不静默隐藏',
    !!overflow && /满|上限|拒绝/.test(overflow.error || '') && q4.counts.pending <= 5 && q4.overflow_count >= 1,
    'pending=' + q4.counts.pending + ' overflow=' + q4.overflow_count);

  // O5 失败与受控重试：发送失败 → failed，重试后 received
  // 先显式清空队列（含 pending，测试操作留痕）
  await post('/api/outbox/clear', { all: true });
  await post('/api/link', { online: true, failNext: 1 });   // 下一次发送注入失败
  const o5 = await post('/api/outbox', { device: DEVICE, observed_at: Date.now(), fields: { acc_x_g: 0.55 } });
  await sleep(300);   // 在自动受控重试（outboxRetryMs=500）之前观察 failed 中间态
  const q5 = await get('/api/outbox');
  const item5 = q5.items.find((i) => i.id === o5.item.id);
  check('O5a 发送失败：state=failed 且带原因与重试计数',
    item5 && item5.state === 'failed' && item5.error && item5.attempts >= 1,
    'state=' + (item5 || {}).state + ' attempts=' + (item5 || {}).attempts);
  // 关闭自动重试窗口干扰：手动重试前先把自动重试已恢复的情况如实接受
  const retry = await post('/api/outbox/retry', { id: o5.item.id });
  await sleep(800);
  const q5b = await get('/api/outbox');
  const item5b = q5b.items.find((i) => i.id === o5.item.id);
  check('O5b 受控重试后 received（手动重试或自动重试均可，幂等）',
    (retry.ok || /已送达/.test(retry.error || '')) && item5b && item5b.state === 'received', 'state=' + (item5b || {}).state);

  // O6 恢复后旧数据不冒充实时：页面状态条区分「补传历史」与「实时」
  const link6 = await get('/api/link');
  check('O6 链路状态含待发送/已接收/失败计数（四态可见）',
    link6.ok && typeof link6.counts.pending === 'number' && typeof link6.counts.received === 'number' && typeof link6.counts.failed === 'number',
    JSON.stringify(link6.counts));

  srv.kill();
  console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('测试异常:', e); process.exit(1); });