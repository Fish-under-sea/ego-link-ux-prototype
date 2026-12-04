/** 第 15 周：处理重复、迟到与过期任务 自检
 *  覆盖：事件去重、命令有效期、取消优先级、乱序不覆盖新状态、
 *  补传观测仍为历史、异常序列注入回归。
 *  运行：node test/dedup-test.js
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = 8085;
const BASE = 'http://127.0.0.1:' + PORT;
const DEVICE = 'DEDUP-TEST-01';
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
    collectTimeoutMs: 3000, storageEnabled: true, storageMaxMb: 4,
    stalePolicy: 'keep', expectedDeviceId: DEVICE,
    cmdTtlMs: 1000, eventDedupWindowMs: 5000,
    fieldUnits: {}, fieldLabels: {},
  }, extra || {});
  const p = path.join(__dirname, '.dedup-test-config.json');
  fs.writeFileSync(p, JSON.stringify(cfg, null, 2));
  return p;
}

function startServer(cfgPath) {
  return spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: Object.assign({}, process.env, { CONFIG_PATH: cfgPath, DATA_DIR: path.join(__dirname, '.test-data', 'dedup') }),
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
  console.log('第 15 周 重复/迟到/过期任务治理 自检\n');
  killStale(PORT);
  fs.rmSync(path.join(__dirname, '.test-data', 'dedup'), { recursive: true, force: true });
  await sleep(1000);
  const srv = startServer(writeCfg());
  await sleep(4000);

  // D1 命令有效期：超过 cmdTtlMs 未被取走 → 作废，板端上线也拿不到
  const d1 = await post('/api/collect', {});
  await sleep(1800);   // > cmdTtlMs=1000，且跨过 1s 心跳（过期收尾）
  const cmd1 = await get('/api/cmd?device=' + DEVICE);
  check('D1 过期命令作废：板端迟到轮询取不到过期命令', !cmd1.cmd, JSON.stringify(cmd1));
  const req1 = (await get('/api/collect/' + d1.request.request_id)).request;
  check('D1b 过期请求如实收尾（expired，不复活）', req1.status === 'expired', 'status=' + req1.status);

  // D2 取消优先级：取消命令下发后，旧 collect 命令即使到达也不执行
  const d2 = await post('/api/collect', {});
  await post('/api/voice/stop', { request_id: d2.request.request_id });
  // 板端此时才来取命令：应拿到 stop_collect 或空，而不是 collect_once
  const cmd2 = await get('/api/cmd?device=' + DEVICE);
  check('D2 取消优先：队列中旧采集命令被移除，板端取不到已取消任务',
    !cmd2.cmd || cmd2.cmd === 'stop_collect', JSON.stringify(cmd2));

  // D3 事件去重：同一 (device,event_id) 重复到达只处理一次
  const evId = 'evt-dedup-001';
  await post('/api/event', { device: DEVICE, event_id: evId, kind: 'motion', observed_at: Date.now() });
  await post('/api/event', { device: DEVICE, event_id: evId, kind: 'motion', observed_at: Date.now() });
  await post('/api/event', { device: DEVICE, event_id: evId, kind: 'motion', observed_at: Date.now() });
  const evs = await get('/api/events');
  const mine = evs.events.filter((e) => e.event_id === evId);
  check('D3 同一事件重复到达：只处理一次（去重计数留痕）',
    mine.length === 1 && evs.dedup_dropped >= 2, 'count=' + mine.length + ' dropped=' + evs.dedup_dropped);

  // D4 乱序：旧观测（更旧 observed_at）不覆盖新状态
  const now = Date.now();
  await post('/api/data', { device: DEVICE, seq: 50, ts: now, acc_x_g: 0.9, acc_y_g: 0, acc_z_g: 0.1 });
  await sleep(200);
  await post('/api/data', { device: DEVICE, seq: 49, ts: now - 5000, acc_x_g: 0.1, acc_y_g: 0.1, acc_z_g: 0.99 });
  await sleep(200);
  const st4 = await get('/api/state');
  check('D4 乱序旧帧不覆盖新状态（seq 倒退拒绝）',
    st4.seq === 50 && Math.abs(st4.fields.acc_x_g - 0.9) < 1e-6,
    'seq=' + st4.seq + ' ax=' + (st4.fields || {}).acc_x_g);

  // D5 补传观测仍可作为历史记录（不因迟到被丢弃）
  const recs = await get('/api/records?limit=20&device=' + DEVICE);
  check('D5 乱序/迟到观测仍落盘为历史（不丢数据）',
    recs.rows.some((r) => r.board_ts === now - 5000), 'found=' + recs.rows.some((r) => r.board_ts === now - 5000));

  // D6 重复提醒抑制：同一事件序列重放不重复触发（与 w12 偏好联动）
  const before = (await get('/api/preferences/stats')).prompts_created;
  await post('/api/event', { device: DEVICE, event_id: 'evt-dedup-002', kind: 'motion', observed_at: Date.now() });
  await post('/api/event', { device: DEVICE, event_id: 'evt-dedup-002', kind: 'motion', observed_at: Date.now() });
  const after = (await get('/api/preferences/stats')).prompts_created;
  check('D6 事件重放不重复提醒（去重先于提醒）', before === after, before + '→' + after);

  // D7 异常序列注入回归：重复+乱序+超时组合后系统仍一致
  const seq = [];
  const seqBase = now + 1000;
  for (let i = 0; i < 5; i++) {
    seq.push(post('/api/data', { device: DEVICE, seq: 60 + i, ts: seqBase + i * 100, acc_x_g: 0.01 * i, acc_y_g: 0, acc_z_g: 1 }));
    seq.push(post('/api/data', { device: DEVICE, seq: 60 + i, ts: seqBase + i * 100, acc_x_g: 0.01 * i, acc_y_g: 0, acc_z_g: 1 })); // 重复
  }
  await Promise.all(seq);
  await sleep(300);
  const st7 = await get('/api/state');
  const recs7 = await get('/api/records?limit=100&device=' + DEVICE);
  // 用板端时间识别本组注入帧（seq 属元数据，不进入 fields）
  const injected = recs7.rows.filter((r) => r.board_ts >= seqBase && r.board_ts <= seqBase + 500);
  const uniq = new Set(injected.map((r) => r.board_ts));
  check('D7 异常序列后状态一致：最新 seq=64，重复帧不落双份',
    st7.seq === 64 && injected.length === 5 && uniq.size === 5,
    'seq=' + st7.seq + ' records=' + injected.length + ' unique_ts=' + uniq.size);

  // D8 服务不可用注入：命令未送达 → 按有效期如实收尾（expired/timeout），不判硬件故障
  const d8 = await post('/api/collect', {});
  await sleep(3500);
  const req8 = (await get('/api/collect/' + d8.request.request_id)).request;
  check('D8 无应答收尾：如实 expired/timeout，并声明不判硬件故障',
    ['timeout', 'expired'].includes(req8.status) && /≠硬件故障/.test(req8.note || ''),
    'status=' + req8.status + ' note=' + String(req8.note || '').slice(0, 24));

  srv.kill();
  console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('测试异常:', e); process.exit(1); });