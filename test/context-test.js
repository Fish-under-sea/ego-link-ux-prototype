/** 第 11 周：根据多源证据组织交互上下文 自检
 *  覆盖：观测/派生状态/交互决策三层、规则时间窗关联、
 *  已知事实＋待确认追问、证据来源与规则版本、冲突/缺失输入。
 *  运行：node test/context-test.js
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = 8089;
const BASE = 'http://127.0.0.1:' + PORT;
const DEVICE = 'CTX-TEST-01';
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
    sourceFreshMs: { imu: 2000, gnss: 5000, network: 5000, vision: 8000 },
    contextWindowMs: 10000,
    fieldUnits: {}, fieldLabels: {},
  }, extra || {});
  const p = path.join(__dirname, '.context-test-config.json');
  fs.writeFileSync(p, JSON.stringify(cfg, null, 2));
  return p;
}

function startServer(cfgPath) {
  return spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: Object.assign({}, process.env, { CONFIG_PATH: cfgPath, DATA_DIR: path.join(__dirname, '.test-data', 'context') }),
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
  console.log('第 11 周 多源证据交互上下文 自检\n');
  killStale(PORT);
  fs.rmSync(path.join(__dirname, '.test-data', 'context'), { recursive: true, force: true });
  await sleep(1000);
  const srv = startServer(writeCfg());
  await sleep(4000);

  // C1 三层结构：观测层 / 派生状态层 / 交互决策层，各带证据与规则版本
  const c1 = await get('/api/context');
  check('C1 上下文含三层且带规则版本',
    c1.ok && c1.observations && c1.derived && c1.decision && c1.rules_version,
    'layers=' + Object.keys(c1).filter((k) => ['observations', 'derived', 'decision'].includes(k)).join(','));
  check('C1b 无数据时决策为「信息不足」而非编造', /不足|未尝试|没有/.test(c1.decision.summary || ''), (c1.decision.summary || '').slice(0, 40));

  // C2 已知事实＋待确认：IMU 新鲜 + GNSS 陈旧 → 陈述事实并追问
  const now = Date.now();
  await post('/api/data', { device: DEVICE, seq: 20, ts: now, acc_x_g: 0.9, acc_y_g: 0.1, acc_z_g: 0.2 });
  await post('/api/source-event', { source: 'gnss', device: DEVICE, status: 'ok', observed_at: now - 8000, lat: 22.5, lon: 113.9, source_kind: 'replay' });
  await sleep(300);
  const c2 = await get('/api/context');
  check('C2a 已知事实引用证据来源与更新时间',
    c2.derived.moving && c2.derived.moving.evidence && c2.derived.moving.evidence.source === 'imu' &&
    c2.derived.moving.evidence.observed_at,
    JSON.stringify(c2.derived.moving || null).slice(0, 120));
  check('C2b 陈旧位置不包装成当前：派生状态标 stale 并保留原时间',
    c2.derived.location && c2.derived.location.stale === true && c2.derived.location.observed_at === now - 8000,
    JSON.stringify(c2.derived.location || null).slice(0, 120));
  check('C2c 决策含待确认追问（位置是否仍有效）',
    Array.isArray(c2.decision.questions) && c2.decision.questions.some((q) => /位置|定位/.test(q)),
    JSON.stringify(c2.decision.questions || []));

  // C3 冲突输入：网络在线但 GNSS no_fix → 不判危险，保留最后有效并说明
  await post('/api/source-event', { source: 'network', device: DEVICE, status: 'ok', observed_at: Date.now(), rssi: -50 });
  await post('/api/source-event', { source: 'gnss', device: DEVICE, status: 'no_fix', observed_at: Date.now() });
  await sleep(300);
  const c3 = await get('/api/context');
  check('C3 冲突/缺失：no_fix 不推导危险，决策说明本次不足',
    c3.derived.location && c3.derived.location.no_fix === true &&
    !/危险|跌倒|紧急/.test(c3.decision.summary || '') &&
    /no_fix|无有效解|不足/.test((c3.decision.summary || '') + JSON.stringify(c3.decision.questions || [])),
    (c3.decision.summary || '').slice(0, 60));

  // C4 摄像头遮挡不解释为危险（只测事实/缺口/追问，note 中的安全声明除外）
  await post('/api/source-event', { source: 'vision', device: DEVICE, status: 'ok', observed_at: Date.now(), label: 'occluded', score: 0.9 });
  await sleep(300);
  const c4 = await get('/api/context');
  const decisionBody = JSON.stringify({ summary: c4.decision.summary, facts: c4.decision.facts, gaps: c4.decision.gaps, questions: c4.decision.questions });
  check('C4 遮挡≠危险：决策只建议重拍/确认，不做人身风险判断',
    !/危险|跌倒|紧急|报警/.test(decisionBody),
    (c4.decision.summary || '').slice(0, 60));

  // C5 模型推断与观测明确区分：派生状态标注 basis=observation|model
  check('C5 派生状态区分观测与模型推断',
    c4.derived.moving && c4.derived.moving.basis === 'observation' &&
    c4.derived.scene && c4.derived.scene.basis === 'model',
    'moving=' + (c4.derived.moving || {}).basis + ' scene=' + (c4.derived.scene || {}).basis);

  // C6 时间窗：超出 contextWindowMs 的观测不进入当前决策证据
  await sleep(11000);
  const c6 = await get('/api/context');
  const imuEv = c6.derived.moving && c6.derived.moving.evidence;
  check('C6 超窗观测不再作为当前事实（陈旧降级）',
    !imuEv || c6.derived.moving.stale === true || c6.derived.moving.state === 'stale',
    JSON.stringify(c6.derived.moving || null).slice(0, 100));

  srv.kill();
  console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('测试异常:', e); process.exit(1); });