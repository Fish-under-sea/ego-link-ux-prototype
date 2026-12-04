/** 第 7 周：按需获取一张环境图像 自检
 *  覆盖：请求关联快照、四态（采集中/成功/不可用/失败）、超时不以旧图冒充、
 *  最少保留策略、回放来源标注。测试板端为协议级模拟；真板取图待实物补验。
 *  运行：node test/snapshot-test.js
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = 8093;
const BASE = 'http://127.0.0.1:' + PORT;
const DEVICE = 'SNAP-TEST-01';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (n, ok, extra = '') => {
  console.log(`${ok ? '  PASS' : '  FAIL'}  ${n}${extra ? '  -> ' + extra : ''}`);
  ok ? pass++ : fail++;
};
const get = async (p) => (await fetch(BASE + p)).json();
const post = async (p, body) =>
  (await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })).json();

/* 最小合法 JPEG（1x1，SOF0 可解析宽高）：测试图像字节，非真实场景 */
const TINY_JPEG_B64 =
  '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwcJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPDs0NDT/wAALCAABAAEBAREA/8QAFAABAQAAAAAAAAAAAAAAAAAAAAv/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AmgAAAP/Z';

function writeCfg(extra) {
  const cfg = Object.assign({
    httpPort: PORT, host: '127.0.0.1', portPath: null,
    autoDetect: false, autoReconnect: false, parseMode: 'auto',
    staleAfterMs: 1200, offlineAfterMs: 60000, mockDevice: false,
    collectTimeoutMs: 4000, storageEnabled: true, storageMaxMb: 4,
    stalePolicy: 'keep', expectedDeviceId: DEVICE,
    snapshotTimeoutMs: 2000, snapshotKeep: 3, snapshotRetentionMinutes: 60,
    fieldUnits: {}, fieldLabels: {},
  }, extra || {});
  const p = path.join(__dirname, '.snapshot-test-config.json');
  fs.writeFileSync(p, JSON.stringify(cfg, null, 2));
  return p;
}

function startServer(cfgPath) {
  return spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: Object.assign({}, process.env, { CONFIG_PATH: cfgPath, DATA_DIR: path.join(__dirname, '.test-data', 'snapshot') }),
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

/* 扮演板端：轮询命令；snap_once 按 mode 回 frame（shot=1）/ cam_error / 不回 */
function startFakeBoard() {
  const st = { on: true, mode: 'ok', seq: 2000 };
  st.timer = setInterval(async () => {
    if (!st.on) return;
    try {
      const d = await get('/api/cmd?device=' + DEVICE);
      if (d && d.cmd === 'snap_once' && d.request_id) {
        st.seq += 1;
        if (st.mode === 'ok') {
          await post('/api/data', { type: 'frame', device: DEVICE, seq: st.seq, shot: 1, request_id: d.request_id, ts: Date.now(), jpeg: TINY_JPEG_B64 });
        } else if (st.mode === 'error') {
          await post('/api/data', { type: 'cam_error', device: DEVICE, seq: st.seq, request_id: d.request_id, reason: 'camera_busy' });
        } // mode=silent：不回，等超时
      }
    } catch (_) {}
  }, 150);
  return st;
}

(async () => {
  console.log('第 7 周 按需环境快照 自检\n');
  killStale(PORT);
  fs.rmSync(path.join(__dirname, '.test-data', 'snapshot'), { recursive: true, force: true });
  await sleep(1000);
  const srv = startServer(writeCfg());
  await sleep(4000);
  const board = startFakeBoard();
  await post('/api/data', { device: DEVICE, seq: 1999, acc_x_g: 0.0, acc_y_g: 0.0, acc_z_g: 1.0 });
  await sleep(300);

  // S1 正常快照：请求关联 + 采集时间 + 字节可取回
  const s1 = await post('/api/snapshot', {});
  check('S1a 创建快照请求返回 request_id', s1.ok && s1.request && s1.request.request_id && s1.request.status !== 'completed', 'rid=' + (s1.request || {}).request_id);
  await sleep(900);
  const s1b = (await get('/api/snapshot/' + s1.request.request_id)).snapshot;
  check('S1b 快照完成：带 request_id、采集/接收时间、尺寸与字节数',
    s1b && s1b.status === 'completed' && s1b.request_id === s1.request.request_id &&
    s1b.recv_ts && s1b.board_ts && s1b.bytes > 0 && s1b.size,
    'status=' + (s1b || {}).status + ' size=' + (s1b || {}).size);
  const imgRes = await fetch(BASE + '/api/snapshot/' + s1.request.request_id + '.jpg');
  check('S1c 图像字节可取回（image/jpeg）', imgRes.status === 200 && imgRes.headers.get('content-type') === 'image/jpeg');
  const firstRid = s1.request.request_id;   // S5 验证保留策略时此图应已被清除

  // S2 采集失败：板端 cam_error → failed，原因如实
  board.mode = 'error';
  const s2 = await post('/api/snapshot', {});
  await sleep(900);
  const s2b = (await get('/api/snapshot/' + s2.request.request_id)).snapshot;
  check('S2 采集失败：status=failed 且带板端原因', s2b && s2b.status === 'failed' && /camera_busy/.test(s2b.error || ''), 'status=' + (s2b || {}).status + ' err=' + (s2b || {}).error);

  // S3 超时：旧图不得标为本次成功
  board.mode = 'silent';
  const s3 = await post('/api/snapshot', {});
  await sleep(2600);
  const s3b = (await get('/api/snapshot/' + s3.request.request_id)).snapshot;
  check('S3 超时：status=timeout 且无图像（不拿上次成功图冒充）',
    s3b && s3b.status === 'timeout' && !s3b.bytes,
    'status=' + (s3b || {}).status + ' bytes=' + (s3b || {}).bytes);
  // 迟到图像：超时后到达 → 只留档为 late，不改写终态
  board.mode = 'ok';
  await post('/api/data', { type: 'frame', device: DEVICE, seq: 2100, shot: 1, request_id: s3.request.request_id, ts: Date.now(), jpeg: TINY_JPEG_B64 });
  await sleep(400);
  const s3c = (await get('/api/snapshot/' + s3.request.request_id)).snapshot;
  check('S3b 迟到快照被隔离：终态保持 timeout，late 标记留痕', s3c && s3c.status === 'timeout' && s3c.late_frame === true, 'status=' + (s3c || {}).status + ' late=' + (s3c || {}).late_frame);

  // S4 画面可用性启发式：极暗/纯色帧标记 usability（保底，非模型推理）
  board.mode = 'ok';
  const s4 = await post('/api/snapshot', {});
  await sleep(900);
  const s4b = (await get('/api/snapshot/' + s4.request.request_id)).snapshot;
  check('S4 快照带可用性预检字段（heuristic，标注非模型）',
    s4b && s4b.usability && s4b.usability.method === 'heuristic' && typeof s4b.usability.usable === 'boolean',
    JSON.stringify((s4b || {}).usability || null));

  // S5 最少保留：只保留最近 snapshotKeep 张，更早的自动清除
  for (let i = 0; i < 3; i++) { await post('/api/snapshot', {}); await sleep(700); }
  const list = await get('/api/snapshot');
  check('S5 最少保留策略：列表不超过 snapshotKeep 张', list.ok && list.snapshots.length <= 3, 'count=' + (list.snapshots || []).length);
  const gone = await fetch(BASE + '/api/snapshot/' + firstRid + '.jpg');
  check('S5b 超出保留的旧图字节已清除（元数据可留痕）', gone.status === 404);

  // S6 回放来源标注：replay 上传必须带 source=replay，且不冒充实时采集
  const s6 = await post('/api/snapshot/replay', { jpeg_b64: TINY_JPEG_B64, captured_at: '2026-10-01T10:00:00+08:00', note: '授权教学历史图像' });
  check('S6 回放图像：source=replay 且保留原采集时间',
    s6.ok && s6.snapshot && s6.snapshot.source === 'replay' && s6.snapshot.board_iso === '2026-10-01T10:00:00+08:00' && s6.snapshot.status === 'completed',
    'source=' + (s6.snapshot || {}).source);

  // S7 无请求的 shot 帧（手动抓拍）不进入快照请求表（沿用第 3 周扩展行为）
  const before = (await get('/api/snapshot')).snapshots.length;
  await post('/api/data', { type: 'frame', device: DEVICE, seq: 2200, shot: 1, ts: Date.now(), jpeg: TINY_JPEG_B64 });
  await sleep(300);
  const after = (await get('/api/snapshot')).snapshots.length;
  check('S7 无 request_id 的抓拍不冒充按需快照请求', before === after, before + '→' + after);

  board.timer && clearInterval(board.timer);
  srv.kill();
  console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('测试异常:', e); process.exit(1); });