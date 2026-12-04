/** 第 8 周：把视觉推理结果变成可理解反馈 自检
 *  覆盖：真实模型适配槽（mock 服务标注）、结构化解析、低分拒识、
 *  分数语义（不冒充正确率）、人工纠正、输入—结果—反馈对应。
 *  运行：node test/vision-test.js
 */
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = 8092;
const BASE = 'http://127.0.0.1:' + PORT;
const MOCK_PORT = 8192;
const DEVICE = 'VISION-TEST-01';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (n, ok, extra = '') => {
  console.log(`${ok ? '  PASS' : '  FAIL'}  ${n}${extra ? '  -> ' + extra : ''}`);
  ok ? pass++ : fail++;
};
const get = async (p) => (await fetch(BASE + p)).json();
const post = async (p, body) =>
  (await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })).json();

const TINY_JPEG_B64 =
  '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwcJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPDs0NDT/wAALCAABAAEBAREA/8QAFAABAQAAAAAAAAAAAAAAAAAAAAv/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AmgAAAP/Z';

/* mock 视觉模型服务：返回可控的标签/分数（明确模拟，不冒充真实推理） */
const mockState = { mode: 'ok', label: 'usable', score: 0.93 };
function startMock() {
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (mockState.mode === 'fail') { res.writeHead(500); return res.end('mock down'); }
      if (mockState.mode === 'garbage') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"unexpected":true}'); }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ label: mockState.label, score: mockState.score, model_version: 'mock-usability-v0' }));
    });
  });
  srv.listen(MOCK_PORT, '127.0.0.1');
  return srv;
}

function writeCfg(extra) {
  const cfg = Object.assign({
    httpPort: PORT, host: '127.0.0.1', portPath: null,
    autoDetect: false, autoReconnect: false, parseMode: 'auto',
    staleAfterMs: 1200, offlineAfterMs: 60000, mockDevice: false,
    collectTimeoutMs: 4000, storageEnabled: true, storageMaxMb: 4,
    stalePolicy: 'keep', expectedDeviceId: DEVICE,
    snapshotTimeoutMs: 2000, snapshotKeep: 10, snapshotRetentionMinutes: 60,
    visionRejectBelow: 0.6,
    fieldUnits: {}, fieldLabels: {},
  }, extra || {});
  const p = path.join(__dirname, '.vision-test-config.json');
  fs.writeFileSync(p, JSON.stringify(cfg, null, 2));
  return p;
}

function startServer(cfgPath, env) {
  return spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: Object.assign({}, process.env, { CONFIG_PATH: cfgPath, DATA_DIR: path.join(__dirname, '.test-data', 'vision') }, env || {}),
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
  console.log('第 8 周 视觉推理反馈 自检\n');
  killStale(PORT);
  fs.rmSync(path.join(__dirname, '.test-data', 'vision'), { recursive: true, force: true });
  await sleep(1000);
  const mock = startMock();
  const srv = startServer(writeCfg(), {
    EYE_VISION_BASE_URL: 'http://127.0.0.1:' + MOCK_PORT, EYE_VISION_API_KEY: 'dummy',
  });
  await sleep(4000);

  // 预置一张回放快照作为输入（标注 replay）
  const snap = await post('/api/snapshot/replay', { jpeg_b64: TINY_JPEG_B64, captured_at: '2026-10-08T10:00:00+08:00', note: '教学测试图像' });
  const rid = snap.snapshot.request_id;

  // W1 正常推理：结构化结果 + 分数语义 + 模型版本 + 输入关联
  mockState.mode = 'ok'; mockState.label = 'usable'; mockState.score = 0.93;
  const w1 = await post('/api/vision/analyze', { request_id: rid });
  check('W1 推理结果结构化：标签/分数/score_type/模型版本/输入关联',
    w1.ok && w1.result && w1.result.label === 'usable' && w1.result.score === 0.93 &&
    w1.result.score_type === 'raw_unclibrated' && w1.result.model_version &&
    w1.result.input_request_id === rid && w1.result.location === 'server',
    JSON.stringify(w1.result || null).slice(0, 120));
  check('W1b 反馈可理解且不说「正确率」', /画面可用/.test(w1.reply || '') && !/正确率|准确率/.test(w1.reply || ''), (w1.reply || '').slice(0, 50));

  // W2 低分拒识：score < visionRejectBelow → 拒识 + 建议重拍，不下确定结论
  mockState.score = 0.42; mockState.label = 'occluded';
  const w2 = await post('/api/vision/analyze', { request_id: rid });
  check('W2 低分拒识：verdict=rejected 且建议重新采集',
    w2.ok && w2.result && w2.result.verdict === 'rejected' && /不确定|拒识|重新|重拍/.test(w2.reply || ''),
    'verdict=' + (w2.result || {}).verdict);

  // W3 高分误判样例：分数高但人工纠正 → 纠正记录保留，原结果不改写
  mockState.score = 0.95; mockState.label = 'usable';
  const w3 = await post('/api/vision/analyze', { request_id: rid });
  const aid = w3.analysis_id;
  const corr = await post('/api/vision/correct', { analysis_id: aid, corrected_label: 'occluded', note: '镜头实际被手指遮挡（高分误判样例）' });
  const w3b = await get('/api/vision/analysis/' + aid);
  check('W3 人工纠正：保留原结果 + 纠正记录，反馈更新',
    corr.ok && w3b.analysis && w3b.analysis.result.label === 'usable' &&
    w3b.analysis.correction && w3b.analysis.correction.corrected_label === 'occluded' &&
    w3b.analysis.correction.corrected_at,
    'orig=' + (w3b.analysis || {}).result?.label + ' corrected=' + (w3b.analysis || {}).correction?.corrected_label);

  // W4 异常结构输出：解析失败 → 明确 unknown，不伪造标签
  mockState.mode = 'garbage';
  const w4 = await post('/api/vision/analyze', { request_id: rid });
  check('W4 异常结构：verdict=unknown 且不伪造标签',
    w4.ok && w4.result && w4.result.verdict === 'unknown' && !w4.result.label && /无法解析|结构/.test(w4.reply || ''),
    'verdict=' + (w4.result || {}).verdict);

  // W5 模型服务失败：明确 failed，可重拍，不拿旧结果冒充
  mockState.mode = 'fail';
  const w5 = await post('/api/vision/analyze', { request_id: rid });
  check('W5 服务失败：verdict=failed 且提示可重试',
    w5.ok && w5.result && w5.result.verdict === 'failed' && /失败|异常|重试/.test(w5.reply || ''),
    'verdict=' + (w5.result || {}).verdict);

  // W6 未配置模型：如实不可用（启发式预检仍在，但不冒充模型推理）
  srv.kill(); await sleep(800);
  const srv2 = startServer(writeCfg(), {});
  await sleep(3500);
  const snap2 = await post('/api/snapshot/replay', { jpeg_b64: TINY_JPEG_B64, captured_at: '2026-10-08T11:00:00+08:00' });
  const w6 = await post('/api/vision/analyze', { request_id: snap2.snapshot.request_id });
  check('W6 未配置视觉模型：verdict=unavailable，不冒充推理',
    w6.ok && w6.result && w6.result.verdict === 'unavailable' && /未配置|不可用/.test(w6.reply || ''),
    'verdict=' + (w6.result || {}).verdict);

  // W7 输入—结果—反馈对应：分析列表可按快照请求过滤
  const list = await get('/api/vision/analyses?request_id=' + snap2.snapshot.request_id);
  check('W7 分析记录与输入快照一一对应', list.ok && list.analyses.length === 1 && list.analyses[0].result.input_request_id === snap2.snapshot.request_id, 'count=' + (list.analyses || []).length);

  srv2.kill(); mock.close();
  console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('测试异常:', e); process.exit(1); });