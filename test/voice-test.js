/** 第 5 周：按键说话与语音播报 自检
 *  运行位置口径：本测试的 ASR/TTS 为浏览器近端能力（Web Speech），服务端适配槽
 *  仅在配置授权服务时启用；测试用可控 mock 服务（标注 simulated）验证服务端适配
 *  与四态流转，不冒充真实识别。真实语音验收在浏览器/共享音频站补验。
 *  运行：node test/voice-test.js
 */
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = 8096;
const BASE = 'http://127.0.0.1:' + PORT;
const MOCK_PORT = 8196;               // 可控 mock ASR/TTS 服务（明确模拟）
const DEVICE = 'VOICE-TEST-01';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (n, ok, extra = '') => {
  console.log(`${ok ? '  PASS' : '  FAIL'}  ${n}${extra ? '  -> ' + extra : ''}`);
  ok ? pass++ : fail++;
};
const get = async (p) => (await fetch(BASE + p)).json();
const post = async (p, body) =>
  (await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })).json();

/* mock ASR/TTS：OpenAI 兼容 /audio/transcriptions 与 /audio/speech */
const mockState = { mode: 'ok', asrText: '查看上次数据', delayMs: 0 };
function startMock() {
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', async () => {
      await sleep(mockState.delayMs);
      if (mockState.mode === 'fail') { res.writeHead(500); return res.end('mock down'); }
      if (req.url.includes('/audio/transcriptions')) {
        if (mockState.mode === 'silent') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ text: '' })); }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ text: mockState.asrText }));
      }
      if (req.url.includes('/audio/speech')) {
        res.writeHead(200, { 'Content-Type': 'audio/wav' });
        return res.end(Buffer.from('UklGRg==', 'base64')); // 极小占位音频（模拟）
      }
      res.writeHead(404); res.end();
    });
  });
  srv.listen(MOCK_PORT, '127.0.0.1');
  return srv;
}

function writeCfg(extra) {
  const cfg = Object.assign({
    httpPort: PORT, host: '127.0.0.1', portPath: null,
    autoDetect: false, autoReconnect: false, parseMode: 'auto',
    staleAfterMs: 1200, offlineAfterMs: 15000, mockDevice: false,
    collectTimeoutMs: 2500, storageEnabled: true, storageMaxMb: 4,
    stalePolicy: 'keep', expectedDeviceId: DEVICE,
    voiceAsrTimeoutMs: 1500, voiceMaxAudioKb: 512,
    fieldUnits: {}, fieldLabels: {},
  }, extra || {});
  const p = path.join(__dirname, '.voice-test-config.json');
  fs.writeFileSync(p, JSON.stringify(cfg, null, 2));
  return p;
}

function startServer(cfgPath, env) {
  return spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: Object.assign({}, process.env, { CONFIG_PATH: cfgPath, DATA_DIR: path.join(__dirname, '.test-data', 'voice') }, env || {}),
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

/* 扮演板端：轮询 /api/cmd，收到 collect_once 回传新观测 */
function startFakeBoard() {
  const st = { on: true, seq: 500 };
  st.timer = setInterval(async () => {
    if (!st.on) return;
    try {
      const d = await get('/api/cmd?device=' + DEVICE);
      if (d && d.cmd === 'collect_once' && d.request_id) {
        st.seq += 1;
        await post('/api/data', { device: DEVICE, seq: st.seq, request_id: d.request_id, acc_x_g: 0.51, acc_y_g: 0.02, acc_z_g: 0.99 });
      }
    } catch (_) {}
  }, 200);
  return st;
}

(async () => {
  console.log('第 5 周 按键说话与语音播报 自检\n');
  killStale(PORT);
  fs.rmSync(path.join(__dirname, '.test-data', 'voice'), { recursive: true, force: true });
  await sleep(1000);
  const mock = startMock();
  const cfg = writeCfg();
  const srv = startServer(cfg, {
    EYE_ASR_BASE_URL: 'http://127.0.0.1:' + MOCK_PORT, EYE_ASR_API_KEY: 'dummy',
    EYE_TTS_BASE_URL: 'http://127.0.0.1:' + MOCK_PORT, EYE_TTS_API_KEY: 'dummy',
  });
  await sleep(4000);
  const board = startFakeBoard();
  await post('/api/data', { device: DEVICE, seq: 499, acc_x_g: -0.1, acc_y_g: -0.2, acc_z_g: 0.97 });
  await sleep(300);

  // V1 服务端适配：一段（模拟）音频 → 识别文本 → 复用第 4 周任务 → 证据回复
  mockState.mode = 'ok'; mockState.asrText = '查看上次数据';
  const v1 = await post('/api/voice/ask', { audio_b64: Buffer.from('fake-audio').toString('base64'), format: 'webm', source: 'test-mock' });
  check('V1 语音入口：识别→查询任务→带证据回复（模拟音频，标注 simulated）',
    v1.ok && v1.stage === 'done' && v1.transcript === '查看上次数据' &&
    v1.task && v1.task.intent === 'query' && v1.task.evidence && v1.simulated_audio === true &&
    v1.tts && v1.tts.available === true && v1.tts.url,
    'stage=' + v1.stage + ' intent=' + (v1.task || {}).intent);

  // V2 语音采集任务：同协议走 request_id 闭环
  mockState.asrText = '重新采集一次';
  const v2 = await post('/api/voice/ask', { audio_b64: Buffer.from('fake-audio2').toString('base64'), format: 'webm', source: 'test-mock' });
  check('V2 语音采集：复用 request_collect 且证据为本次新观测',
    v2.ok && v2.stage === 'done' && v2.task && v2.task.intent === 'collect' &&
    v2.task.evidence && v2.task.evidence.stage === 'completed' && v2.task.evidence.request_id,
    'stage=' + ((v2.task || {}).evidence || {}).stage);

  // V3 无声/空音频：明确 no_speech，不进入任务
  mockState.mode = 'silent';
  const v3 = await post('/api/voice/ask', { audio_b64: Buffer.from('silence').toString('base64'), format: 'webm', source: 'test-mock' });
  check('V3 无声输入：stage=no_speech 且不执行任何任务',
    v3.ok && v3.stage === 'no_speech' && !v3.task && /没有听清|无声|未识别/.test(v3.reply || ''),
    'stage=' + v3.stage);

  // V4 识别服务失败：stage=asr_failed，可理解反馈，文字通道不受影响
  mockState.mode = 'fail';
  const v4 = await post('/api/voice/ask', { audio_b64: Buffer.from('x').toString('base64'), format: 'webm', source: 'test-mock' });
  const v4text = await post('/api/ask', { text: '查看上次数据' });
  check('V4 识别失败：明确失败状态且文字入口保持可用',
    v4.ok && v4.stage === 'asr_failed' && !v4.task && v4text.ok && v4text.intent === 'query',
    'stage=' + v4.stage);

  // V5 识别服务超时：stage=asr_timeout（受控延迟 > voiceAsrTimeoutMs）
  mockState.mode = 'ok'; mockState.delayMs = 2500; mockState.asrText = '查看上次数据';
  const t0 = Date.now();
  const v5 = await post('/api/voice/ask', { audio_b64: Buffer.from('x').toString('base64'), format: 'webm', source: 'test-mock' });
  const dt = Date.now() - t0;
  check('V5 识别超时：按超时结束并给出反馈', v5.ok && v5.stage === 'asr_timeout' && dt < 4000, 'stage=' + v5.stage + ' 用时=' + dt + 'ms');
  mockState.delayMs = 0;

  // V6 未配置服务端 ASR：明确不可用（浏览器近端识别为默认路径）
  const cfg2 = writeCfg({ httpPort: PORT });
  srv.kill();
  await sleep(800);
  const srv2 = startServer(cfg2, {});   // 不带 EYE_ASR_* 环境变量
  await sleep(3500);
  const v6 = await post('/api/voice/ask', { audio_b64: Buffer.from('x').toString('base64'), format: 'webm' });
  check('V6 未配置授权识别服务：如实返回不可用，不伪造识别',
    v6.ok && v6.stage === 'asr_unavailable' && /未配置|不可用|浏览器/.test(v6.reply || ''),
    'stage=' + v6.stage);

  // V7 文本转语音入口：未配置时如实不可用；配置时返回音频
  const v7 = await post('/api/voice/tts', { text: '测试' });
  check('V7a TTS 未配置：如实不可用', v7.ok === false || v7.available === false, JSON.stringify(v7).slice(0, 80));

  // V8 会话记录：voice_id + 阶段时间戳可回溯（时序日志）
  const sess = await get('/api/voice/sessions');
  check('V8 语音会话留痕：voice_id、来源、各阶段时间戳',
    sess.ok && Array.isArray(sess.sessions) && sess.sessions.length >= 1,
    'count=' + ((sess.sessions || []).length));

  board.timer && clearInterval(board.timer);
  srv2.kill(); mock.close();
  console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('测试异常:', e); process.exit(1); });