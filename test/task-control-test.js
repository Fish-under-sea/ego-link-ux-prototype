/** 第 6 周：让语音任务可以澄清与停止 自检
 *  覆盖：有限多轮澄清、任务取消、迟到结果隔离、request_id 时序日志与响应测量。
 *  运行：node test/task-control-test.js
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = 8095;
const BASE = 'http://127.0.0.1:' + PORT;
const DEVICE = 'TASK-TEST-01';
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
    collectTimeoutMs: 6000, storageEnabled: true, storageMaxMb: 4,
    stalePolicy: 'keep', expectedDeviceId: DEVICE,
    fieldUnits: {}, fieldLabels: {},
  }, extra || {});
  const p = path.join(__dirname, '.task-control-test-config.json');
  fs.writeFileSync(p, JSON.stringify(cfg, null, 2));
  return p;
}

function startServer(cfgPath) {
  return spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: Object.assign({}, process.env, { CONFIG_PATH: cfgPath, DATA_DIR: path.join(__dirname, '.test-data', 'taskctl') }),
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

/* 扮演板端：可配置延迟回复（模拟慢响应/迟到），回执与观测分离。
 * 回执走真实板端协议：整行 {"type":"ack",...}（无数值字段），与固件一致。 */
function startFakeBoard() {
  const st = { on: true, seq: 900, delayMs: 150, ackOnly: false };
  st.timer = setInterval(async () => {
    if (!st.on) return;
    try {
      const d = await get('/api/cmd?device=' + DEVICE);
      if (d && d.cmd === 'collect_once' && d.request_id) {
        st.seq += 1;
        const seq = st.seq, rid = d.request_id;
        setTimeout(async () => {
          try {
            await post('/api/data', { type: 'ack', device: DEVICE, seq, request_id: rid, status: 'received' });
            if (!st.ackOnly) {
              // 观测使用新 seq：真实板端在取消后继续采集，序号递增（旧 seq 已被回执占用）
              st.seq += 1;
              await post('/api/data', { device: DEVICE, seq: st.seq, request_id: rid, acc_x_g: 0.77, acc_y_g: 0.01, acc_z_g: 0.9 });
            }
          } catch (_) {}
        }, st.delayMs);
      }
    } catch (_) {}
  }, 150);
  return st;
}

(async () => {
  console.log('第 6 周 语音任务澄清与停止 自检\n');
  killStale(PORT);
  fs.rmSync(path.join(__dirname, '.test-data', 'taskctl'), { recursive: true, force: true });
  await sleep(1000);
  const srv = startServer(writeCfg());
  await sleep(4000);
  const board = startFakeBoard();
  await post('/api/data', { device: DEVICE, seq: 899, acc_x_g: -0.1, acc_y_g: -0.2, acc_z_g: 0.97 });
  await sleep(300);

  // K1 澄清 → 选择 → 执行（有限多轮上下文）
  const k1a = await post('/api/ask', { text: '帮我弄一下数据' });
  check('K1a 歧义输入返回澄清与会话 id', k1a.ok && k1a.intent === 'clarify' && !!k1a.session_id, 'session=' + k1a.session_id);
  const k1b = await post('/api/ask', { session_id: k1a.session_id, choice: 2 });
  check('K1b 用户选「重新采集」后执行采集并带证据',
    k1b.ok && k1b.intent === 'collect' && k1b.evidence && k1b.evidence.stage === 'completed' && k1b.session_id === k1a.session_id,
    'stage=' + (k1b.evidence || {}).stage);

  // K2 澄清 → 重新输入（覆盖原话，仍在同一会话）
  const k2a = await post('/api/ask', { text: '弄一下' });
  const k2b = await post('/api/ask', { session_id: k2a.session_id, text: '查看上次数据' });
  check('K2 澄清后重新输入：同会话内改为查询', k2b.ok && k2b.intent === 'query' && k2b.session_id === k2a.session_id, 'intent=' + k2b.intent);

  // K3 澄清 → 停止：会话关闭，不执行任务
  const k3a = await post('/api/ask', { text: '搞一下数据' });
  const k3b = await post('/api/voice/stop', { session_id: k3a.session_id });
  const k3c = await post('/api/ask', { session_id: k3a.session_id, choice: 1 });
  check('K3 澄清中停止：会话已取消且后续选择被拒绝',
    k3b.ok && k3b.cancelled === true && k3c.ok === false && /已取消|已停止/.test(k3c.error || k3c.reply || ''),
    'stop=' + JSON.stringify(k3b).slice(0, 60));

  // K4 执行中取消 + 迟到观测隔离（板端慢响应 2s，取消在 300ms）
  board.delayMs = 2000;
  const k4a = await post('/api/ask', { text: '重新采集一次' });   // 同步等待型入口，先拿 session
  // 上一句会等到完成；改用异步入口验证执行中取消：
  const k4b = await post('/api/voice/task', { text: '再采集一次' }); // 异步：立即返回 request_id
  check('K4a 异步任务入口立即返回 request_id 与 session', k4b.ok && k4b.request_id && k4b.session_id, 'rid=' + k4b.request_id);
  await sleep(300);
  const k4c = await post('/api/voice/stop', { session_id: k4b.session_id });
  const reqAfterCancel = (await get('/api/collect/' + k4b.request_id)).request;
  check('K4b 执行中取消：请求状态 cancelled 且下发取消命令',
    k4c.ok && reqAfterCancel.status === 'cancelled',
    'status=' + reqAfterCancel.status);
  await sleep(2500); // 等板端迟到观测到达
  const reqLate = (await get('/api/collect/' + k4b.request_id)).request;
  check('K4c 迟到观测被隔离：不复活已取消任务，记录 late 标记',
    reqLate.status === 'cancelled' && !reqLate.observation && reqLate.late_observation === true,
    'status=' + reqLate.status + ' late=' + reqLate.late_observation);
  const sessLate = (await get('/api/voice/sessions')).nl_sessions.find((s) => s.session_id === k4b.session_id);
  check('K4d 取消后会话不回到播报态（status 保持 cancelled）', sessLate && sessLate.status === 'cancelled', 'status=' + (sessLate || {}).status);
  board.delayMs = 150;

  // K5 新任务不被旧任务结果覆盖：取消旧任务后立刻发起新任务并完成
  board.delayMs = 1500;
  const k5old = await post('/api/voice/task', { text: '重新采集' });
  await sleep(200);
  await post('/api/voice/stop', { session_id: k5old.session_id });
  board.delayMs = 150;
  const k5new = await post('/api/voice/task', { text: '再采集一次' });
  await sleep(2000); // 等旧任务的迟到观测到达（板端延迟 1.5s + 轮询间隔）
  const reqNew = (await get('/api/collect/' + k5new.request_id)).request;
  const reqOld = (await get('/api/collect/' + k5old.request_id)).request;
  check('K5 连续两次任务：新任务完成、旧任务保持取消（互不覆盖）',
    reqNew.status === 'completed' && reqOld.status === 'cancelled' &&
    reqNew.observation && reqNew.request_id !== reqOld.request_id,
    'new=' + reqNew.status + ' old=' + reqOld.status);
  board.delayMs = 150;

  // K6 时序日志：request_id 关联，输入结束→首次反馈 / →完成 可测量
  // 按 request_id 过滤查询：全局日志有 400 条上限，板端高频 ack 会挤掉早期条目
  const log = await get('/api/task-log?request_id=' + k5new.request_id);
  check('K6a 任务日志存在且带 request_id 关联', log.ok && Array.isArray(log.entries) && log.entries.length > 0, 'count=' + (log.entries || []).length);
  const done = log.entries.find((e) => e.event === 'completed');
  const created = log.entries.find((e) => e.event === 'created');
  check('K6b 响应时间可计算：完成时刻 - 创建时刻 > 0（同一服务端时钟）',
    done && created && done.at > created.at && (done.at - created.at) < 5000,
    'ms=' + (done && created ? done.at - created.at : '?'));
  const logOld = await get('/api/task-log?request_id=' + k5old.request_id);
  const cancelEntry = logOld.entries.find((e) => e.event === 'cancelled');
  const lateEntry = logOld.entries.find((e) => e.event === 'late_observation');
  check('K6c 取消与迟到事件均留痕（取消→反馈停止可测量）', !!cancelEntry && !!lateEntry,
    'cancel=' + !!cancelEntry + ' late=' + !!lateEntry);

  // K7 停止不存在的会话：如实报错，不影响其他任务
  const k7 = await post('/api/voice/stop', { session_id: 'voice-nonexistent' });
  check('K7 停止未知会话：如实返回不存在', k7.ok === false && /不存在|未找到/.test(k7.error || ''), JSON.stringify(k7).slice(0, 60));

  board.timer && clearInterval(board.timer);
  srv.kill();
  console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('测试异常:', e); process.exit(1); });