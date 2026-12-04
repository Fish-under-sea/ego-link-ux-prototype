/** 第 10 周：区分传感器观测与当前状态 自检
 *  覆盖：多源独立状态（未尝试/失败/成功/陈旧）、数据年龄、
 *  补传按原观测时间解释、no_fix 不等于设备故障、无证据不补造位置。
 *  运行：node test/multisource-test.js
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = 8090;
const BASE = 'http://127.0.0.1:' + PORT;
const DEVICE = 'MULTI-TEST-01';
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
    sourceFreshMs: { imu: 1500, gnss: 3000, network: 3000, vision: 5000 },
    fieldUnits: {}, fieldLabels: {},
  }, extra || {});
  const p = path.join(__dirname, '.multisource-test-config.json');
  fs.writeFileSync(p, JSON.stringify(cfg, null, 2));
  return p;
}

function startServer(cfgPath) {
  return spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: Object.assign({}, process.env, { CONFIG_PATH: cfgPath, DATA_DIR: path.join(__dirname, '.test-data', 'multisource') }),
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
  console.log('第 10 周 多源观测与当前状态 自检\n');
  killStale(PORT);
  fs.rmSync(path.join(__dirname, '.test-data', 'multisource'), { recursive: true, force: true });
  await sleep(1000);
  const srv = startServer(writeCfg());
  await sleep(4000);

  // M1 未尝试：刚启动，各源状态 not_attempted（不假定硬件已上线）
  const m1 = await get('/api/sources');
  check('M1 初始各源为未尝试/未知，不假定全部硬件上线',
    m1.ok && m1.sources.imu && m1.sources.imu.state === 'not_attempted' &&
    m1.sources.gnss && m1.sources.gnss.state === 'not_attempted',
    'imu=' + (m1.sources || {}).imu?.state + ' gnss=' + (m1.sources || {}).gnss?.state);

  // M2 IMU 成功：真实上报 → fresh，带观测时间与数据年龄
  const t0 = Date.now();
  await post('/api/data', { device: DEVICE, seq: 10, ts: t0, acc_x_g: 0.01, acc_y_g: 0.02, acc_z_g: 0.99 });
  await sleep(200);
  const m2 = await get('/api/sources');
  check('M2 IMU 成功：state=fresh 且年龄可计算',
    m2.sources.imu.state === 'fresh' && typeof m2.sources.imu.age_ms === 'number' && m2.sources.imu.age_ms < 1500 &&
    m2.sources.imu.observed_at && m2.sources.imu.received_at,
    'state=' + m2.sources.imu.state + ' age=' + m2.sources.imu.age_ms);

  // M3 陈旧：超过 sourceFreshMs.imu 后 → stale（保留最后值与原时间）
  // tick 周期 2s：1500ms 阈值 + 最长 2s tick 延迟，等 3.8s 确保已重算
  await sleep(3800);
  const m3 = await get('/api/sources');
  check('M3 IMU 陈旧：state=stale 且保留最后观测时间（不清空、不判故障）',
    m3.sources.imu.state === 'stale' && m3.sources.imu.observed_at && m3.sources.imu.last_value,
    'state=' + m3.sources.imu.state);

  // M4 GNSS no_fix：本次无有效解 ≠ 设备故障；保留最后有效位置与时间
  await post('/api/source-event', { source: 'gnss', device: DEVICE, status: 'ok', observed_at: t0 - 60000, lat: 22.5, lon: 113.9, note: '历史有效定位（测试值）' });
  await sleep(200);
  await post('/api/source-event', { source: 'gnss', device: DEVICE, status: 'no_fix', observed_at: Date.now() });
  await sleep(200);
  const m4 = await get('/api/sources');
  check('M4 no_fix：state=no_fix 而非 failed；保留最后有效值与时间并说明本次不足',
    m4.sources.gnss.state === 'no_fix' && m4.sources.gnss.last_value && m4.sources.gnss.last_value.lat === 22.5 &&
    m4.sources.gnss.last_observed_at && /no_fix|无有效解|不足/.test(m4.sources.gnss.note || ''),
    'state=' + m4.sources.gnss.state);

  // M5 失败：采集错误 → failed（与 no_fix 区分）
  await post('/api/source-event', { source: 'network', device: DEVICE, status: 'error', error: 'wifi_disconnect', observed_at: Date.now() });
  await sleep(200);
  const m5 = await get('/api/sources');
  check('M5 采集失败：state=failed 且带原因', m5.sources.network.state === 'failed' && /wifi_disconnect/.test(m5.sources.network.error || ''), 'state=' + m5.sources.network.state);

  // M6 网络在线但位置未更新：两源独立，互不冒充
  await post('/api/source-event', { source: 'network', device: DEVICE, status: 'ok', observed_at: Date.now(), rssi: -55 });
  await sleep(200);
  const m6 = await get('/api/sources');
  check('M6 网络在线但 GNSS 仍 no_fix：各源独立状态',
    m6.sources.network.state === 'fresh' && m6.sources.gnss.state === 'no_fix',
    'net=' + m6.sources.network.state + ' gnss=' + m6.sources.gnss.state);

  // M7 补传：按原观测时间解释（历史观测），不冒充当前
  const oldTs = Date.now() - 120000;
  await post('/api/data', { device: DEVICE, seq: 11, ts: oldTs, acc_x_g: 0.5, acc_y_g: 0.5, acc_z_g: 0.5, backfill: true });
  await sleep(300);
  const m7 = await get('/api/sources');
  check('M7 补传观测：按原观测时间记为历史，不刷新当前状态',
    m7.sources.imu.state === 'stale' && m7.sources.imu.backfill_count >= 1,
    'state=' + m7.sources.imu.state + ' backfill=' + m7.sources.imu.backfill_count);
  const recs = await get('/api/records?limit=5&device=' + DEVICE);
  const bf = recs.rows.find((r) => r.backfill === true);
  check('M7b 补传记录落盘带 backfill 标记与原板端时间', !!bf && bf.board_ts === oldTs, 'board_ts=' + (bf || {}).board_ts);

  // M8 无证据不补造位置：从未上报的源保持 not_attempted
  const m8 = await get('/api/sources');
  check('M8 未上报的源不补造数据', m8.sources.vision.state === 'not_attempted' && !m8.sources.vision.last_value, 'vision=' + m8.sources.vision.state);

  srv.kill();
  console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('测试异常:', e); process.exit(1); });