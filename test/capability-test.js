/** 第 13 周：连接目标端推理与联网服务 自检
 *  覆盖：运行位置清单、能力路由（本地基础 vs 联网增强）、
 *  断外网后本地能力仍可用、不可用如实提示、目标端推理接入记录。
 *  运行：node test/capability-test.js
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = 8087;
const BASE = 'http://127.0.0.1:' + PORT;
const DEVICE = 'CAP-TEST-01';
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
    fieldUnits: {}, fieldLabels: {},
  }, extra || {});
  const p = path.join(__dirname, '.capability-test-config.json');
  fs.writeFileSync(p, JSON.stringify(cfg, null, 2));
  return p;
}

function startServer(cfgPath, env) {
  return spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: Object.assign({}, process.env, { CONFIG_PATH: cfgPath, DATA_DIR: path.join(__dirname, '.test-data', 'capability') }, env || {}),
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
  console.log('第 13 周 能力路由与运行位置 自检\n');
  killStale(PORT);
  fs.rmSync(path.join(__dirname, '.test-data', 'capability'), { recursive: true, force: true });
  await sleep(1000);
  const srv = startServer(writeCfg(), { EYE_LLM_BASE_URL: 'http://127.0.0.1:9/none', EYE_LLM_API_KEY: 'dummy' });
  await sleep(4000);

  // R1 运行位置清单：每项能力标注 device / edge / server 与验证状态
  const r1 = await get('/api/capabilities');
  check('R1 能力清单含运行位置与验证状态',
    r1.ok && Array.isArray(r1.capabilities) && r1.capabilities.length >= 5 &&
    r1.capabilities.every((c) => c.name && c.location && c.verified !== undefined),
    'count=' + (r1.capabilities || []).length);
  const imuCap = r1.capabilities.find((c) => c.name === 'imu_collect');
  check('R1b IMU 采集标注设备端运行', imuCap && imuCap.location === 'device', 'loc=' + (imuCap || {}).location);
  const llmCap = r1.capabilities.find((c) => c.name === 'llm_nlu');
  check('R1c LLM 标注服务端/联网且未验证不冒充', llmCap && llmCap.location === 'server' && llmCap.network === true, 'loc=' + (llmCap || {}).location);

  // R2 能力路由：查询任务 → 本地服务端（不依赖外网）
  await post('/api/data', { device: DEVICE, seq: 30, acc_x_g: 0.1, acc_y_g: 0.2, acc_z_g: 0.98 });
  await sleep(300);
  const r2 = await post('/api/capabilities/route', { task: 'query_latest' });
  check('R2 查询路由到本地服务端（离线可用）',
    r2.ok && r2.route.location === 'server' && r2.route.offline_capable === true,
    JSON.stringify(r2.route || null).slice(0, 100));

  // R3 联网增强不可达 → 降级本地基线，如实标注
  const r3 = await post('/api/ask', { text: '查看上次数据' });
  check('R3 LLM 不可达：回退本地 rule 基线且标注 fallback',
    r3.ok && r3.mode === 'rule' && r3.fallback === true && r3.evidence,
    'mode=' + r3.mode + ' fallback=' + r3.fallback);

  // R4 断外网模拟：联网能力标 unavailable，本地能力仍可用
  const r4 = await post('/api/capabilities/simulate-offline', { offline: true });
  const caps4 = await get('/api/capabilities');
  const llm4 = caps4.capabilities.find((c) => c.name === 'llm_nlu');
  const query4 = await post('/api/capabilities/route', { task: 'query_latest' });
  check('R4 断外网：联网能力不可用、本地查询仍可路由',
    r4.ok && llm4.available === false && query4.ok && query4.route.offline_capable === true,
    'llm=' + (llm4 || {}).available + ' query=' + (query4.route || {}).location);
  const ask4 = await post('/api/ask', { text: '查看上次数据' });
  check('R4b 断外网时语言助手仍可用（本地基线）', ask4.ok && ask4.evidence, 'mode=' + ask4.mode);
  await post('/api/capabilities/simulate-offline', { offline: false });

  // R5 目标端推理接入记录：板端上报推理结果（协议级），位置标 device
  const r5 = await post('/api/device-inference', {
    device: DEVICE, model: 'espdl-usability-tiny', task: 'usability',
    label: 'usable', score: 0.88, latency_ms: 42, observed_at: Date.now(),
    note: '协议级模拟上报；真实目标端运行包待端侧课补验',
  });
  check('R5 目标端推理记录：位置 device、带模型/时延/验证状态',
    r5.ok && r5.record.location === 'device' && r5.record.model && r5.record.latency_ms === 42 &&
    r5.record.verified === false,
    JSON.stringify(r5.record || null).slice(0, 120));
  const r5b = await get('/api/device-inference');
  check('R5b 目标端推理记录可回溯', r5b.ok && r5b.records.length >= 1, 'count=' + (r5b.records || []).length);

  // R6 电脑推理不冒充目标端：近端边缘验证如实标注
  const r6 = await post('/api/device-inference', {
    device: 'EDGE-PC', model: 'mock-usability', task: 'usability', label: 'usable', score: 0.9,
    location: 'edge', note: '近端边缘验证',
  });
  check('R6 近端边缘运行如实标注 edge，不认定端侧部署完成',
    r6.ok && r6.record.location === 'edge' && /近端|边缘/.test(r6.record.note || ''),
    'loc=' + (r6.record || {}).location);

  srv.kill();
  console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('测试异常:', e); process.exit(1); });