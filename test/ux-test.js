/** 第 16 周：用任务与运行数据检验体验 自检
 *  覆盖：任务完成率/响应时间/打扰抑制/恢复成功率计算口径、
 *  两轮对照（无第二轮如实说明）、真人测试登记（缺字段拒绝、不补造）。
 *  运行：node test/ux-test.js
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = 8084;
const BASE = 'http://127.0.0.1:' + PORT;
const DEVICE = 'UX-TEST-01';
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
    collectTimeoutMs: 1500, storageEnabled: true, storageMaxMb: 4,
    stalePolicy: 'keep', expectedDeviceId: DEVICE,
    cmdTtlMs: 1200, eventDedupWindowMs: 5000, outboxMax: 3,
    snapshotTimeoutMs: 1500,
    fieldUnits: {}, fieldLabels: {},
  }, extra || {});
  const p = path.join(__dirname, '.ux-test-config.json');
  fs.writeFileSync(p, JSON.stringify(cfg, null, 2));
  return p;
}

function startServer(cfgPath) {
  return spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: Object.assign({}, process.env, { CONFIG_PATH: cfgPath, DATA_DIR: path.join(__dirname, '.test-data', 'ux') }),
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

/* 扮演板端：轮询命令并回传新观测（指标需要真实 dispatched/acked/completed 样本） */
function startFakeBoard() {
  const st = { on: true, seq: 400 };
  st.timer = setInterval(async () => {
    if (!st.on) return;
    try {
      const d = await get('/api/cmd?device=' + DEVICE);
      if (d && d.cmd === 'collect_once' && d.request_id) {
        st.seq += 1;
        await post('/api/data', { type: 'ack', device: DEVICE, seq: st.seq, request_id: d.request_id, status: 'received' });
        st.seq += 1;
        await post('/api/data', { device: DEVICE, seq: st.seq, request_id: d.request_id, acc_x_g: 0.2, acc_y_g: 0.1, acc_z_g: 0.97 });
      }
    } catch (_) {}
  }, 120);
  return st;
}

(async () => {
  console.log('第 16 周 体验指标与两轮对照 自检\n');
  killStale(PORT);
  fs.rmSync(path.join(__dirname, '.test-data', 'ux'), { recursive: true, force: true });
  await sleep(1000);
  const srv = startServer(writeCfg());
  await sleep(4000);
  const board = startFakeBoard();
  await post('/api/data', { device: DEVICE, seq: 399, acc_x_g: 0.05, acc_y_g: 0.05, acc_z_g: 0.99 });
  await sleep(300);

  // U1 指标口径：有真实请求后才计算完成率（小样本如实体现）
  const c1 = await post('/api/collect', {});   // 板端应答 → completed
  await sleep(1200);
  const m1 = await get('/api/metrics');
  check('U1 指标可用且口径写明分母',
    m1.ok && typeof m1.task.completion_rate_pct === 'number' && /completed \//.test(m1.task.completion_denominator),
    'rate=' + m1.task.completion_rate_pct + '% terminal=' + m1.task.terminal);
  check('U1b 小样本说明存在，不外推', m1.notes.some((n) => /小样本|协议级/.test(n)));

  // U2 响应时间来自同一服务端时钟：受理与设备侧反馈分开，避免 0ms 低估等待
  check('U2 受理/设备反馈分开统计且有真实样本',
    m1.task.accepted_ms.n >= 1 && m1.task.device_feedback_ms.n >= 1 &&
    /created → dispatched/.test(m1.task.accepted_definition || '') &&
    /设备侧首次回执\/结果/.test(m1.task.device_feedback_definition || ''),
    JSON.stringify({ acc: m1.task.accepted_ms, dev: m1.task.device_feedback_ms }));

  // U3 两轮对照：引用不存在的轮次时如实说明（不推算、不补造）
  const cmp0 = await get('/api/tests/compare?r1=9&r2=8');
  check('U3 无对应轮次时如实说明，不编造对照',
    cmp0.ok === false && /没有第 9 轮/.test(cmp0.error || ''), cmp0.error);

  // U4 实际运行两轮测试（协议级），对照只比较两轮记录
  const r1 = await post('/api/test-run', { round: 1, cases: ['T05', 'T06', 'T10', 'T11'] });
  check('U4a 第一轮运行成功且含恢复类用例', r1.ok && r1.results.length === 4 && r1.results.every((r) => r.case), 'pass=' + r1.summary.passed);
  if (r1.summary.passed !== 4) console.log('  [debug] 未通过用例：' + JSON.stringify(r1.results.filter((r) => !r.pass).map((r) => ({ c: r.case, a: r.actual, s: r.skip }))));
  const r2 = await post('/api/test-run', { round: 2, cases: ['T05', 'T06', 'T10', 'T11'] });
  check('U4b 第二轮运行成功（同一 runner）', r2.ok && r2.results.length === 4, 'pass=' + r2.summary.passed);
  const cmp = await get('/api/tests/compare?r1=1&r2=2');
  check('U4c 两轮对照逐用例列出，标注 same/only_one_round',
    cmp.ok && Array.isArray(cmp.rows) && cmp.rows.length === 4 &&
    cmp.rows.every((r) => ['same', 'improved_or_regressed', 'only_one_round'].includes(r.changed)),
    JSON.stringify(cmp.rows.map((r) => r.case + ':' + r.changed)));

  // U5 恢复成功率来自最近一轮的恢复类用例
  const m2 = await get('/api/metrics');
  check('U5 恢复成功率按最近一轮恢复类用例计算',
    m2.recovery.available === true && Array.isArray(m2.recovery.cases) && m2.recovery.cases.length >= 3 &&
    typeof m2.recovery.recovery_success_pct === 'number',
    'pct=' + m2.recovery.recovery_success_pct + '% cases=' + (m2.recovery.cases || []).length);

  // U6 打扰抑制比：提醒/抑制计数来自真实偏好模块
  check('U6 打扰抑制比可算（分母含被抑制次数）',
    typeof m2.prompts.suppression_ratio_pct === 'number' || m2.prompts.prompts_created + m2.prompts.prompts_suppressed === 0,
    JSON.stringify(m2.prompts).slice(0, 120));

  // U7 真人测试登记：缺字段直接拒绝，不补造
  const bad = await post('/api/user-tests', { participant_code: 'P01', cohort: 'peer', task: '查询状态' });
  check('U7 缺 result 字段拒绝登记', bad.ok === false && /缺少必填字段/.test(bad.error || ''), bad.error);
  const empty = await get('/api/user-tests');
  check('U7b 未登记时不显示成功率', empty.ok && empty.count === 0 && empty.summary.success_rate_pct === null && /尚无真人测试记录/.test(empty.summary.sample_note),
    JSON.stringify(empty.summary));

  // U8 合法登记：匿名编号 + 同伴口径 + 小样本说明
  const good = await post('/api/user-tests', {
    participant_code: 'P01', cohort: 'peer', task: '查询并解释状态', result: 'success',
    duration_ms: 42000, help_count: 1, understood: true, recovered: false, note: '首次未找到停止按钮',
    version: 'course-w16',
  });
  check('U8 合法登记写入小样本记录', good.ok && good.record.participant_code === 'P01' && good.record.cohort === 'peer', JSON.stringify(good.record || {}).slice(0, 80));
  const list = await get('/api/user-tests');
  check('U8b 汇总带小样本声明与外推限制',
    list.count === 1 && list.summary.success_rate_pct === 100 && /小样本（n=1）/.test(list.summary.sample_note),
    list.summary.sample_note);

  // U9 非法 cohort 拒绝（无目标用户参与必须标 peer）
  const badCohort = await post('/api/user-tests', { participant_code: 'P02', cohort: 'everyone', task: 't', result: 'success' });
  check('U9 非法 cohort 拒绝', badCohort.ok === false && /cohort 只能是/.test(badCohort.error || ''), badCohort.error);

  // U10 任务日志留痕真人测试登记（可回溯）
  const log = await get('/api/task-log');
  check('U10 登记事件进入任务日志', log.ok && log.entries.some((e) => e.event === 'user_test_recorded'), 'events=' + (log.entries || []).length);

  board.timer && clearInterval(board.timer);
  srv.kill();
  console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('测试异常:', e); process.exit(1); });