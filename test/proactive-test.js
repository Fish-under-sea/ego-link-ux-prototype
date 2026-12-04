/** 第 9 周：用视觉事件触发一次主动询问 + 首轮完整任务测试 自检
 *  覆盖：事件触发主动询问（确认/忽略/冷却）、拒绝后不反复打扰、
 *  误判纠正联动、首轮 T 用例自动化记录（原始留痕）。
 *  运行：node test/proactive-test.js
 */
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = 8091;
const BASE = 'http://127.0.0.1:' + PORT;
const MOCK_PORT = 8191;
const DEVICE = 'PROACT-TEST-01';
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

const mockState = { label: 'occluded', score: 0.9 };
function startMock() {
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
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
    visionRejectBelow: 0.6, promptCooldownMs: 1500,
    fieldUnits: {}, fieldLabels: {},
  }, extra || {});
  const p = path.join(__dirname, '.proactive-test-config.json');
  fs.writeFileSync(p, JSON.stringify(cfg, null, 2));
  return p;
}

function startServer(cfgPath, env) {
  return spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: Object.assign({}, process.env, { CONFIG_PATH: cfgPath, DATA_DIR: path.join(__dirname, '.test-data', 'proactive') }, env || {}),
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

/* 扮演板端：snap_once 回帧 */
function startFakeBoard() {
  const st = { on: true, seq: 3000 };
  st.timer = setInterval(async () => {
    if (!st.on) return;
    try {
      const d = await get('/api/cmd?device=' + DEVICE);
      if (d && d.cmd === 'snap_once' && d.request_id) {
        st.seq += 1;
        await post('/api/data', { type: 'frame', device: DEVICE, seq: st.seq, shot: 1, request_id: d.request_id, ts: Date.now(), jpeg: TINY_JPEG_B64 });
      }
    } catch (_) {}
  }, 150);
  return st;
}

async function newSnapshot() {
  const s = await post('/api/snapshot', {});
  for (let i = 0; i < 15; i++) {
    await sleep(250);
    const cur = (await get('/api/snapshot/' + s.request.request_id)).snapshot;
    if (cur && cur.status !== 'capturing') return cur;
  }
  return null;
}

(async () => {
  console.log('第 9 周 视觉事件主动询问 + 首轮测试 自检\n');
  killStale(PORT);
  fs.rmSync(path.join(__dirname, '.test-data', 'proactive'), { recursive: true, force: true });
  await sleep(1000);
  const mock = startMock();
  const srv = startServer(writeCfg(), { EYE_VISION_BASE_URL: 'http://127.0.0.1:' + MOCK_PORT, EYE_VISION_API_KEY: 'dummy' });
  await sleep(4000);
  const board = startFakeBoard();
  await post('/api/data', { device: DEVICE, seq: 2999, acc_x_g: 0, acc_y_g: 0, acc_z_g: 1 });
  await sleep(300);

  // P1 遮挡事件 → 主动询问「是否重拍」
  mockState.label = 'occluded'; mockState.score = 0.9;
  const snap1 = await newSnapshot();
  const a1 = await post('/api/vision/analyze', { request_id: snap1.request_id });
  const prompts1 = await get('/api/prompts');
  const p1 = prompts1.prompts.find((x) => x.analysis_id === a1.analysis_id);
  check('P1 遮挡判定触发主动询问（是否重拍）',
    p1 && p1.kind === 'retake' && p1.status === 'pending' && /重拍|重新采集/.test(p1.question || ''),
    'kind=' + (p1 || {}).kind + ' status=' + (p1 || {}).status);

  // P2 用户确认重拍 → 创建新快照请求并关联询问
  const p2 = await post('/api/prompts/respond', { prompt_id: p1.prompt_id, action: 'confirm' });
  check('P2 确认：询问 resolved 且关联新快照请求',
    p2.ok && p2.prompt.status === 'confirmed' && p2.prompt.followup_request_id,
    'followup=' + (p2.prompt || {}).followup_request_id);

  // P3 冷却：同一事件立即再次分析 → 不重复询问
  const snap3 = await newSnapshot();
  const a3 = await post('/api/vision/analyze', { request_id: snap3.request_id });
  const prompts3 = await get('/api/prompts');
  const dup = prompts3.prompts.filter((x) => x.analysis_id === a3.analysis_id);
  check('P3 冷却期内同类事件不重复询问', dup.length === 0, 'count=' + dup.length);

  // P4 用户忽略 → 冷却期内不打扰；冷却结束后同类事件可再问一次
  await sleep(1600);
  const snap4 = await newSnapshot();
  const a4 = await post('/api/vision/analyze', { request_id: snap4.request_id });
  const prompts4 = await get('/api/prompts');
  const p4 = prompts4.prompts.find((x) => x.analysis_id === a4.analysis_id);
  check('P4a 冷却结束后可再次询问', !!p4 && p4.status === 'pending', 'found=' + !!p4);
  await post('/api/prompts/respond', { prompt_id: p4.prompt_id, action: 'ignore' });
  const snap4b = await newSnapshot();
  const a4b = await post('/api/vision/analyze', { request_id: snap4b.request_id });
  const prompts4b = await get('/api/prompts');
  const dup4 = prompts4b.prompts.filter((x) => x.analysis_id === a4b.analysis_id);
  check('P4b 用户忽略后冷却期内不再打扰', dup4.length === 0, 'count=' + dup4.length);

  // P5 正常画面（usable）不触发询问
  await sleep(1600);
  mockState.label = 'usable'; mockState.score = 0.95;
  const snap5 = await newSnapshot();
  const a5 = await post('/api/vision/analyze', { request_id: snap5.request_id });
  const prompts5 = await get('/api/prompts');
  check('P5 画面可用不触发主动询问', !prompts5.prompts.some((x) => x.analysis_id === a5.analysis_id));

  // P6 误判纠正联动：usable 被人工纠正为 occluded → 触发询问（纠错影响后续）
  const corr = await post('/api/vision/correct', { analysis_id: a5.analysis_id, corrected_label: 'occluded', note: '实际遮挡（高分误判）' });
  const prompts6 = await get('/api/prompts');
  const p6 = prompts6.prompts.find((x) => x.analysis_id === a5.analysis_id);
  check('P6 人工纠正为遮挡后触发询问', corr.ok && !!p6 && p6.trigger === 'correction', 'trigger=' + (p6 || {}).trigger);

  // P7 首轮完整任务测试：T 用例自动化执行并留原始记录
  const run = await post('/api/test-run', { round: 1, cases: ['T01b', 'T03', 'T04', 'T05', 'T06', 'T08'] });
  check('P7a 首轮测试运行返回逐用例结果', run.ok && Array.isArray(run.results) && run.results.length === 6, 'count=' + (run.results || []).length);
  check('P7b 每条结果含预期/实际/通过与否/证据', run.results.every((r) => r.case && r.expected && r.actual !== undefined && typeof r.pass === 'boolean'),
    JSON.stringify(run.results[0] || {}).slice(0, 100));
  const runs = await get('/api/test-run');
  check('P7c 测试记录可回溯（含版本与时间）', runs.ok && runs.runs.length >= 1 && runs.runs[0].round === 1 && runs.runs[0].version, 'runs=' + (runs.runs || []).length);

  board.timer && clearInterval(board.timer);
  srv.kill(); mock.close();
  console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('测试异常:', e); process.exit(1); });