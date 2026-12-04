/** 第 12 周：让用户纠错影响后续提醒 自检
 *  覆盖：确认/纠正/忽略/稍后/恢复默认五种反馈、偏好版本与回退、
 *  重复事件去重、关闭后不打扰、偏好可查看可清除、前后对照。
 *  运行：node test/preference-test.js
 */
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = 8088;
const BASE = 'http://127.0.0.1:' + PORT;
const MOCK_PORT = 8188;
const DEVICE = 'PREF-TEST-01';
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

function startMock() {
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ label: 'occluded', score: 0.9, model_version: 'mock-usability-v0' }));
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
    snapshotTimeoutMs: 2000, snapshotKeep: 20, snapshotRetentionMinutes: 60,
    visionRejectBelow: 0.6, promptCooldownMs: 800,
    fieldUnits: {}, fieldLabels: {},
  }, extra || {});
  const p = path.join(__dirname, '.preference-test-config.json');
  fs.writeFileSync(p, JSON.stringify(cfg, null, 2));
  return p;
}

function startServer(cfgPath, env) {
  return spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: Object.assign({}, process.env, { CONFIG_PATH: cfgPath, DATA_DIR: path.join(__dirname, '.test-data', 'preference') }, env || {}),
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

async function analyzeOccluded() {
  const snap = await post('/api/snapshot/replay', { jpeg_b64: TINY_JPEG_B64, captured_at: new Date().toISOString(), note: '偏好测试图像' });
  return await post('/api/vision/analyze', { request_id: snap.snapshot.request_id });
}

(async () => {
  console.log('第 12 周 用户纠错与偏好 自检\n');
  killStale(PORT);
  fs.rmSync(path.join(__dirname, '.test-data', 'preference'), { recursive: true, force: true });
  await sleep(1000);
  const mock = startMock();
  const srv = startServer(writeCfg(), { EYE_VISION_BASE_URL: 'http://127.0.0.1:' + MOCK_PORT, EYE_VISION_API_KEY: 'dummy' });
  await sleep(4000);

  // F1 默认偏好：retake 提醒开启，版本 v1
  const f1 = await get('/api/preferences');
  check('F1 默认偏好可查看且带版本', f1.ok && f1.preferences.retake_prompt === true && f1.version >= 1, 'v=' + f1.version);

  // F2 忽略 → 短期偏好：同类提醒在抑制窗口内不再出现
  const a2 = await analyzeOccluded();
  const p2 = (await get('/api/prompts')).prompts.find((x) => x.analysis_id === a2.analysis_id);
  await post('/api/prompts/respond', { prompt_id: p2.prompt_id, action: 'ignore' });
  const prefs2 = await get('/api/preferences');
  check('F2 忽略被记录为显式反馈（含时间与来源询问）',
    prefs2.feedback.length >= 1 && prefs2.feedback[0].action === 'ignore' && prefs2.feedback[0].prompt_id === p2.prompt_id,
    JSON.stringify(prefs2.feedback[0] || null).slice(0, 100));

  // F3 「这次不用提醒」→ 关闭 retake 提醒（偏好版本 +1），后续遮挡不再询问
  const f3 = await post('/api/preferences', { action: 'set', key: 'retake_prompt', value: false, reason: '这次不用提醒' });
  check('F3a 关闭提醒：偏好更新且版本递增', f3.ok && f3.preferences.retake_prompt === false && f3.version > prefs2.version, 'v=' + f3.version);
  await sleep(900); // 过冷却
  const a3 = await analyzeOccluded();
  const prompts3 = (await get('/api/prompts')).prompts.filter((x) => x.analysis_id === a3.analysis_id);
  check('F3b 关闭后同类事件不再打扰', prompts3.length === 0, 'count=' + prompts3.length);

  // F4 稍后：snooze 到期前不打扰，到期后恢复
  await post('/api/preferences', { action: 'set', key: 'retake_prompt', value: true });
  const f4 = await post('/api/preferences', { action: 'snooze', key: 'retake_prompt', ms: 1200 });
  await sleep(900);
  const a4 = await analyzeOccluded();
  const prompts4 = (await get('/api/prompts')).prompts.filter((x) => x.analysis_id === a4.analysis_id);
  check('F4a 稍后期间不打扰', f4.ok && prompts4.length === 0, 'count=' + prompts4.length);
  await sleep(700);
  const a4b = await analyzeOccluded();
  const prompts4b = (await get('/api/prompts')).prompts.filter((x) => x.analysis_id === a4b.analysis_id);
  check('F4b 稍后到期后恢复提醒', prompts4b.length === 1, 'count=' + prompts4b.length);

  // F5 恢复默认：一键回到默认偏好，版本递增，历史保留
  const f5 = await post('/api/preferences', { action: 'reset' });
  check('F5 恢复默认：retake_prompt=true 且版本递增、变更历史保留',
    f5.ok && f5.preferences.retake_prompt === true && f5.version > f4.version && f5.history.length >= 3,
    'v=' + f5.version + ' history=' + (f5.history || []).length);

  // F6 版本回退：回到指定历史版本
  const targetV = f3.version;   // 关闭提醒的那个版本
  const f6 = await post('/api/preferences', { action: 'rollback', version: targetV });
  check('F6 回退到历史版本：偏好与该版本一致',
    f6.ok && f6.preferences.retake_prompt === false && f6.rolled_back_to === targetV,
    'v=' + f6.version + ' retake=' + (f6.preferences || {}).retake_prompt);

  // F7 重复事件去重：同一事件序列重放不重复提醒（冷却 + 偏好双重）
  await post('/api/preferences', { action: 'reset' });
  await sleep(900);
  const a7 = await analyzeOccluded();
  const p7 = (await get('/api/prompts')).prompts.filter((x) => x.analysis_id === a7.analysis_id);
  const a7b = await analyzeOccluded();   // 立即重放同类事件
  const p7b = (await get('/api/prompts')).prompts.filter((x) => x.analysis_id === a7b.analysis_id);
  check('F7 同一事件重放：冷却期内不重复提醒', p7.length === 1 && p7b.length === 0, 'first=' + p7.length + ' replay=' + p7b.length);

  // F8 前后对照统计：提醒次数/抑制次数可计算
  const stats = await get('/api/preferences/stats');
  check('F8 前后对照数据：提醒/抑制/反馈计数可查',
    stats.ok && typeof stats.prompts_created === 'number' && typeof stats.prompts_suppressed === 'number' && stats.prompts_suppressed >= 1,
    JSON.stringify(stats).slice(0, 120));

  // F9 清除本轮偏好：反馈记录可清（用户可控）
  const f9 = await post('/api/preferences', { action: 'clear_feedback' });
  const prefs9 = await get('/api/preferences');
  check('F9 清除本轮反馈记录', f9.ok && prefs9.feedback.length === 0, 'count=' + (prefs9.feedback || []).length);

  srv.kill(); mock.close();
  console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('测试异常:', e); process.exit(1); });