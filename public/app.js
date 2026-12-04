/* =====================================================================
   ESP32-S3-EYE 三轴传感器监控 —— 前端
   只渲染后端推送的【真实】数据：
     · 实时     → 正常显示
     · 停采     → 保留旧值/旧时间，提示「未更新」
     · 拔出/释放 → 立即清空，不显示任何数值
   页面不写死任何传感器值。
   ===================================================================== */
(() => {
'use strict';

const $ = (id) => document.getElementById(id);

const els = {
  statusPill: $('statusPill'), statusText: $('statusText'),
  staleBadge: $('staleBadge'),
  deviceId: $('deviceId'), deviceCheck: $('deviceCheck'),
  offlineBanner: $('offlineBanner'), offlineTitle: $('offlineTitle'), offlineHint: $('offlineHint'),

  imuPanel: $('imuPanel'), imuTag: $('imuTag'), levelDot: $('levelDot'),
  levelCap: $('levelCap'), btnLevelZero: $('btnLevelZero'),

  mDeviceId: $('mDeviceId'), mMac: $('mMac'), mTransport: $('mTransport'),
  boardTime: $('boardTime'), recvTime: $('recvTime'), skew: $('skew'), lastUpdate: $('lastUpdate'),

  chartUnit: $('chartUnit'), chartRange: $('chartRange'), mainChart: $('mainChart'), chartHint: $('chartHint'),
  btnChartAC: $('btnChartAC'), btnChartPause: $('btnChartPause'),

  portSelect: $('portSelect'), baudSelect: $('baudSelect'),
  btnConnect: $('btnConnect'), btnDisconnect: $('btnDisconnect'), btnRefresh: $('btnRefresh'),
  chkAuto: $('chkAuto'),
  rawLog: $('rawLog'), btnClearLog: $('btnClearLog'),
  btnDiag: $('btnDiag'), diagOut: $('diagOut'),
  btnProbe: $('btnProbe'), btnRecord: $('btnRecord'),

  deviceSelect: $('deviceSelect'), limitSelect: $('limitSelect'),
  btnQuery: $('btnQuery'), btnCsv: $('btnCsv'), recordsTable: $('recordsTable'),

  // 远程采集（第 2 周）
  collectMode: $('collectMode'), collectChannel: $('collectChannel'),
  collectReqId: $('collectReqId'), collectSteps: $('collectSteps'),
  collectNote: $('collectNote'), collectObs: $('collectObs'), collectSim: $('collectSim'),
  btnCollect: $('btnCollect'), btnReportToggle: $('btnReportToggle'),

  // 教学求助（第 3 周）
  helpBadge: $('helpBadge'), helpTag: $('helpTag'), helpAlert: $('helpAlert'),
  helpTitle: $('helpTitle'), helpDesc: $('helpDesc'),
  btnHelpAck: $('btnHelpAck'), btnHelpCancel: $('btnHelpCancel'), btnHelpReset: $('btnHelpReset'),
  camView: $('camView'), camPlaceholder: $('camPlaceholder'), camTag: $('camTag'),
  camStats: $('camStats'), camNote: $('camNote'),
  btnCamStart: $('btnCamStart'), btnCamStop: $('btnCamStop'), btnCamShot: $('btnCamShot'),
  btnCamApply: $('btnCamApply'), camSize: $('camSize'), camQuality: $('camQuality'), camFps: $('camFps'),
  camShot: $('camShot'), camShotTag: $('camShotTag'), camShotPlaceholder: $('camShotPlaceholder'),
  camShotDownload: $('camShotDownload'), camShotInfo: $('camShotInfo'), camShotSize: $('camShotSize'),
  helpChannel: $('helpChannel'), helpId: $('helpId'), helpSteps: $('helpSteps'),
  helpNote: $('helpNote'), helpEvidence: $('helpEvidence'),
};

// ---------------------------------------------------------------- 状态
const S = {
  page: 'live',
  connected: false,
  live: false,
  stale: false,
  portOpen: false,
  wifiDownlink: false,   // 板端正通过 WiFi 轮询取命令（拔掉 USB 也能下发）
  downlinkKind: null,    // 'serial' | 'wifi' | null
  transport: null,
  device: null,
  deviceId: null,
  deviceMac: null,
  deviceVerified: null,
  expectedDeviceId: null,
  lastDataAt: null,
  boardTs: null,
  boardIso: null,
  seq: null,
  meta: { units: {}, labels: {}, historyMax: 600 },
  history: new Map(),   // field -> [{t, v}]
  order: [],            // 字段出现顺序
};

let ws = null;
let needDraw = true;
let recording = false;

// ---------------------------------------------------------------- 工具
const fmtTime = (ts) => new Date(ts).toLocaleTimeString('zh-CN', { hour12: false });
const pad = (n, w) => String(n).padStart(w, '0');
function fmtFull(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  return `${pad(d.getHours(), 2)}:${pad(d.getMinutes(), 2)}:${pad(d.getSeconds(), 2)}.${pad(d.getMilliseconds(), 3)}`;
}
function fmtNum(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return String(v);
  const a = Math.abs(v);
  if (a !== 0 && (a < 0.01 || a >= 100000)) return v.toExponential(2);
  if (Number.isInteger(v)) return String(v);
  return v.toFixed(a < 10 ? 2 : a < 100 ? 1 : 0);
}

/* 坐标轴刻度格式化：按量程选小数位，避免出现 1.76e-3 / 1.13e-5 这类
 * 科学计数法（刻度看着像坏了），同时把 -0.00 归一成 0.00 */
function fmtAxis(v, span) {
  if (!Number.isFinite(v)) return '';
  const s = Math.abs(span);
  const d = s >= 10 ? 0 : s >= 1 ? 1 : s >= 0.1 ? 2 : s >= 0.01 ? 3 : 4;
  let out = v.toFixed(d);
  if (/^-0(\.0+)?$/.test(out)) out = out.slice(1);
  return out;
}
const escHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const labelOf = (k) => (S.meta.labels && S.meta.labels[k]) || k;
const unitOf = (k) => (S.meta.units && S.meta.units[k]) || '';
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------------------------------------------------------------- 三轴加速度面板
const IMU_RE = /^acc_([xyz])_(raw|g|ms2)$/;
const AXIS_LABEL = { x: 'X 轴', y: 'Y 轴', z: 'Z 轴' };

// 水平归零基准：记录"板子平放"时的 X/Y 读数，之后圆点按相对值绘制。
// 传感器零偏或摆放倾斜都能靠一次归零校正，不影响上报的原始数值。
let LEVEL_ZERO = (() => {
  try {
    const v = JSON.parse(localStorage.getItem('levelZero') || 'null');
    return (v && Number.isFinite(v.x) && Number.isFinite(v.y)) ? v : null;
  } catch { return null; }
})();

function updateLevelCap() {
  if (els.levelCap) {
    els.levelCap.textContent = LEVEL_ZERO
      ? `相对水平面（已归零 X₀=${LEVEL_ZERO.x.toFixed(2)} Y₀=${LEVEL_ZERO.y.toFixed(2)}）`
      : '重力方向（水平放置时居中）';
  }
  if (els.btnLevelZero) els.btnLevelZero.textContent = LEVEL_ZERO ? '清除归零' : '水平归零';
}

function setLevelZero(z) {
  LEVEL_ZERO = z;
  try {
    if (z) localStorage.setItem('levelZero', JSON.stringify(z));
    else localStorage.removeItem('levelZero');
  } catch { /* 隐私模式下 localStorage 可能不可用 */ }
  updateLevelCap();
  needDraw = true;
}

/* 三轴面板的 DOM 节点缓存。
 *
 * 性能要点：原实现每收到一帧就 `els.imuPanel.innerHTML = col('x')+col('y')+col('z')`，
 * 即每秒重建约 10 次、每次 ~15 个节点 —— 浏览器必须重新解析 HTML 并重排整块面板。
 * 在 10Hz 上报下这会持续抢占主线程，表现为页面"卡顿"。
 * 改为：结构只建一次，之后仅更新文本与进度条宽度（不触发重排）。 */
let imuNodes = null;

function buildImuPanel() {
  els.imuPanel.innerHTML = '';
  const mk = (axis) => {
    const d = document.createElement('div');
    d.className = 'axis ' + axis;
    d.innerHTML =
      '<div class="axis-top">' +
        '<span class="axis-name ' + axis + '">' + AXIS_LABEL[axis] + '</span>' +
        '<span class="axis-ms2">— m/s²</span>' +
      '</div>' +
      '<div class="axis-g"><b>—</b><span class="u">g</span></div>' +
      '<div class="axis-bar"><i></i></div>';
    els.imuPanel.appendChild(d);
    return {
      ms2: d.querySelector('.axis-ms2'),
      g:   d.querySelector('.axis-g b'),
      bar: d.querySelector('.axis-bar i'),
    };
  };
  imuNodes = { x: mk('x'), y: mk('y'), z: mk('z') };
}

function imuEmpty(msg) {
  els.imuPanel.classList.remove('stale');
  imuNodes = null;                       // 结构已被替换，缓存失效
  els.imuPanel.innerHTML = `<div class="imu-empty">${escHtml(msg)}</div>`;
}

function renderImu(fields) {
  const axes = { x: {}, y: {}, z: {} };
  let has = false;
  for (const [k, v] of Object.entries(fields)) {
    const m = IMU_RE.exec(k);
    if (!m) continue;
    has = true;
    axes[m[1]][m[2]] = v;
  }
  if (!has) {
    imuEmpty('等待设备上报 acc_*_g / acc_*_ms2 真实数据…');
    els.imuTag.textContent = '等待板端上报';
    els.imuTag.className = 'tag';
    els.levelDot.style.left = '50%';
    els.levelDot.style.top = '50%';
    return;
  }

  if (!imuNodes) buildImuPanel();        // 首次有数据时建结构

  for (const axis of ['x', 'y', 'z']) {
    const a = axes[axis];
    const g = a.g != null ? a.g : null;
    const ms2 = a.ms2 != null ? a.ms2 : null;
    const n = imuNodes[axis];
    // 只在文本真的变了才写 DOM（避免无意义的重排）
    const ms2Text = ms2 != null ? fmtNum(ms2) + ' m/s²' : '— m/s²';
    if (n.ms2.textContent !== ms2Text) n.ms2.textContent = ms2Text;
    const gText = g != null ? fmtNum(g) : '—';
    if (n.g.textContent !== gText) n.g.textContent = gText;
    // 进度条：以 ±2g 为满量程，中心线为 0
    let barStyle = 'left:50%;width:0';
    if (g != null) {
      const w = clamp(Math.abs(g) / 2, 0, 1) * 50;
      barStyle = g >= 0 ? `left:50%;width:${w}%` : `left:${50 - w}%;width:${w}%`;
    }
    if (n.bar.style.cssText !== barStyle) n.bar.style.cssText = barStyle;
  }

  els.imuPanel.classList.toggle('stale', !S.live);
  const tagText = S.live ? '实时' : '停采保留';
  if (els.imuTag.textContent !== tagText) els.imuTag.textContent = tagText;
  const tagCls = 'tag' + (S.live ? ' tag-ok' : ' tag-warn');
  if (els.imuTag.className !== tagCls) els.imuTag.className = tagCls;

  // 重力方向指示：静止水平时居中；倾斜时圆点偏向重力在 XY 平面的投影方向。
  // 若已「水平归零」，则按相对基准的差值绘制。
  const ax = axes.x.g, ay = axes.y.g;
  if (ax != null && ay != null && Number.isFinite(ax) && Number.isFinite(ay)) {
    S.lastAx = ax; S.lastAy = ay;
    const zx = LEVEL_ZERO ? LEVEL_ZERO.x : 0;
    const zy = LEVEL_ZERO ? LEVEL_ZERO.y : 0;
    const R = 38;
    els.levelDot.style.left = clamp(50 - (ax - zx) * R, 10, 90) + '%';
    els.levelDot.style.top = clamp(50 - (ay - zy) * R, 10, 90) + '%';
  }
}

// ---------------------------------------------------------------- 状态渲染
function renderStatus() {
  const pill = els.statusPill;
  pill.classList.remove('pill-on', 'pill-off', 'pill-warn');

  if (!S.connected && !S.portOpen) {
    pill.classList.add('pill-off');
    els.statusText.textContent = '未检测到开发板';
    els.staleBadge.classList.add('hidden');
    els.offlineBanner.classList.remove('hidden');
    els.offlineTitle.textContent = '未检测到 ESP32 开发板';
    els.offlineHint.textContent = '设备拔出或离线时，此处不会显示任何数值。请连接开发板（USB 供电/调试），并确保已烧录上报程序。';
  } else if (!S.live && !S.lastDataAt) {
    pill.classList.add('pill-warn');
    els.statusText.textContent = '已连接 · 等待数据';
    els.staleBadge.classList.add('hidden');
    els.offlineBanner.classList.remove('hidden');
    els.offlineTitle.textContent = '已连接，但尚未收到数据';
    els.offlineHint.textContent = '开发板已连接但还没有上报任何一帧数据。请确认固件正在运行，且 WiFi 能访问本机服务地址。';
  } else if (!S.live) {
    // 停采保留：旧值与旧时间保留，提示「未更新」
    pill.classList.add('pill-warn');
    els.statusText.textContent = '已停采 · 保留末次数据';
    els.staleBadge.classList.remove('hidden');
    els.offlineBanner.classList.add('hidden');
  } else {
    pill.classList.add('pill-on');
    els.statusText.textContent = S.transport === 'wifi' ? '已连接 · WiFi 上报' : '已连接 · 串口';
    els.staleBadge.classList.add('hidden');
    els.offlineBanner.classList.add('hidden');
  }

  els.deviceId.textContent = S.deviceId || '—';
  renderDeviceCheck();

  els.mDeviceId.textContent = S.deviceId || '—';
  els.mMac.textContent = S.deviceMac || '—';
  els.mTransport.textContent = S.transport === 'wifi' ? 'WiFi（独立网络上传）'
    : S.transport === 'serial' ? 'USB 串口（调试通道）' : '—';

  els.boardTime.textContent = S.boardIso
    ? S.boardIso.replace('T', ' ').replace('Z', ' UTC')
    : (S.boardTs ? fmtFull(S.boardTs) : '—');
  els.recvTime.textContent = S.lastDataAt ? fmtFull(S.lastDataAt) : '—';

  if (S.lastDataAt && S.boardTs) {
    const sk = Math.round(S.lastDataAt - S.boardTs);
    els.skew.textContent = `${sk >= 0 ? '+' : ''}${sk} ms`;
    els.skew.style.color = Math.abs(sk) < 2000 ? 'var(--ok)' : 'var(--warn)';
  } else {
    els.skew.textContent = '—';
    els.skew.style.color = '';
  }

  if (S.lastDataAt) {
    const ago = ((Date.now() - S.lastDataAt) / 1000).toFixed(1);
    els.lastUpdate.textContent = `${fmtFull(S.lastDataAt)}（${ago}s 前）`;
  } else {
    els.lastUpdate.textContent = '—';
  }

  els.btnDisconnect.disabled = !S.connected && !S.portOpen;
}

// 每秒刷新「XX 秒前」
setInterval(() => { if (S.lastDataAt) renderStatus(); }, 1000);

// 本组设备身份校验徽章
function renderDeviceCheck() {
  const el = els.deviceCheck;
  if (!el) return;
  if (!S.expectedDeviceId) {
    el.className = 'badge-dev neutral';
    el.textContent = '未设本组标识';
    return;
  }
  if (S.deviceVerified === true) {
    el.className = 'badge-dev ok';
    el.textContent = '✓ 本组设备';
  } else if (S.deviceVerified === false) {
    el.className = 'badge-dev bad';
    el.textContent = '⚠ 非本组';
  } else {
    el.className = 'badge-dev neutral';
    el.textContent = '—';
  }
}

// ---------------------------------------------------------------- 清空
function clearAllData() {
  S.history.clear();
  S.order = [];
  imuEmpty('等待设备上报 acc_*_g / acc_*_ms2 真实数据…');
  els.imuTag.textContent = '等待板端上报';
  els.imuTag.className = 'tag';
  els.levelDot.style.left = '50%';
  els.levelDot.style.top = '50%';
  els.chartHint.textContent = '三轴加速度实时曲线（X 红 / Y 绿 / Z 蓝），窗口 10 秒。点「去直流」可把三条曲线叠到同一水平线，便于对比波形。数据由本组设备实时上报，页面未写死任何值。';
  needDraw = true;
}

// ---------------------------------------------------------------- 采样入库 + 渲染
function renderSample(fields, ts) {
  renderImu(fields);

  // 暂停时冻结波形：不再往历史缓冲追加，曲线停在当前画面（其他面板照常实时）
  if (CHART_PAUSED) return;

  // 用服务端采样时刻作横轴（比浏览器接收时刻稳），无则退回本地时间
  const t = Number.isFinite(ts) ? ts : Date.now();
  for (const [k, v] of Object.entries(fields)) {
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    if (!S.history.has(k)) S.history.set(k, []);
    const arr = S.history.get(k);
    arr.push({ t, v });
    const max = S.meta.historyMax || 600;
    if (arr.length > max) arr.splice(0, arr.length - max);
    if (!S.order.includes(k)) S.order.push(k);
  }

  needDraw = true;
}

// ---------------------------------------------------------------- 绘图
/* 画布尺寸缓存。
 *
 * 性能要点：getBoundingClientRect() 会强制浏览器立即完成一次同步布局
 * （forced synchronous layout）。图表每重绘一次就调用一次，8~10Hz 下等于
 * 每秒额外触发十几次全页重排 —— 这是实时页卡顿的第三个来源。
 * 画布尺寸只在「窗口缩放」和「页面切换」（隐藏时尺寸为 0）时才会变，
 * 因此缓存测量结果，仅在这两个时机失效重测。 */
const _rectCache = new WeakMap();
let _rectEpoch = 0;
function invalidateCanvasRects() { _rectEpoch++; }

function fitCanvas(canvas) {
  const dpr = window.devicePixelRatio || 1;
  let c = _rectCache.get(canvas);
  if (!c || c.epoch !== _rectEpoch) {
    const rect = canvas.getBoundingClientRect();
    c = { epoch: _rectEpoch, w: rect.width, h: rect.height };
    _rectCache.set(canvas, c);
  }
  const w = Math.max(1, Math.round(c.w || canvas.clientWidth || 300));
  const h = Math.max(1, Math.round(c.h || canvas.clientHeight || 200));
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

// 三轴曲线颜色（红/绿/蓝，与卡片图例一致）
const AXIS_COLOR = { x: '#e24b4a', y: '#639922', z: '#378add' };

// 「去直流」模式：减去各轴窗口均值，三条曲线叠在同一水平线上，
// 便于像示波器那样对比三轴波形（绝对值仍在卡片左上角照常显示）。默认开启。
let CHART_AC = true;
// 波形暂停：冻结曲线（停止往历史缓冲里追加），其他面板继续实时刷新
let CHART_PAUSED = false;
// 去直流基准 / 量程的平滑跟随状态。窗口每滑动一帧，中位数与分位数都会小幅跳变，
// 直接拿来定标会让整幅画面抖动，这里做慢速跟随（指数平滑）。
const DC_REF = {};
const RANGE_SMOOTH = {};

function drawMainChart() {
  const unit = els.chartUnit ? els.chartUnit.value : 'g';
  const suffix = unit === 'ms2' ? 'ms2' : 'g';
  const { ctx, w, h } = fitCanvas(els.mainChart);
  ctx.clearRect(0, 0, w, h);

  // 只取最近 WINDOW 个点。参照老师的示波器（缓冲仅 3.1s、X 轴约 -9s~0s），
  // 窗口取 10 秒（10Hz → 100 点），曲线不会被密集的点堆成一团。
  const WINDOW = 100;
  // 三轴历史（三者同帧上报，时间轴一致）。
  // 关键：先对「整段历史」做 9 点滑动平均，再截取显示窗口。
  // 若只对窗口内数据做因果滑动平均，窗口最左侧（最旧）的点会因为
  // 之前的样本已移出窗口而平滑不足，原噪声裸露、幅度看着变大
  // —— 同一段数据在不同位置观感不一致，就是这个原因。
  const series = ['x', 'y', 'z'].map((ax) => {
    const full = S.history.get('acc_' + ax + '_' + suffix) || [];
    const smFull = smooth(full.map((p) => p.v), 9);
    const start = Math.max(0, full.length - WINDOW);
    const arr = full.slice(start);
    const sm = smFull.slice(start);
    if (CHART_AC && sm.length) {
      // 用中位数作直流基准（比均值稳）；再做慢速跟随，
      // 否则窗口滑动时中位数跳变会让整条曲线上下抖
      const sorted = [...sm].sort((a, b) => a - b);
      const raw = sorted[Math.floor(sorted.length / 2)];
      const key = ax + '_' + suffix;
      const prev = DC_REF[key];
      const ref = prev == null ? raw : prev + 0.12 * (raw - prev);
      DC_REF[key] = ref;
      for (let i = 0; i < sm.length; i++) sm[i] -= ref;
    }
    return { ax, n: full.length, lastAbs: arr.length ? arr[arr.length - 1].v : 0, pts: arr.map((p, i) => ({ t: p.t, v: sm[i] })) };
  }).filter((s) => s.pts.length >= 2);

  if (!series.length) {
    ctx.fillStyle = '#9aa5b5';
    ctx.font = '13px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(S.connected ? '等待设备数据…' : '设备未连接，无曲线', w / 2, h / 2);
    return;
  }

  const padL = 58, padR = 14, padT = 18, padB = 26;
  const cw = w - padL - padR, ch = h - padT - padB;

  // Y 轴量程：默认「自动」——量程随波形自适应，静止平稳、剧烈晃动撑满；
  // 也可锁定固定档位（±0.5g / ±1g / ±2g）。
  const rangeSel = els.chartRange ? els.chartRange.value : 'auto';
  let min, max;
  if (rangeSel !== 'auto') {
    const half = Number(rangeSel) * (unit === 'ms2' ? 9.80665 : 1);
    min = -half; max = half;
  } else {
    // 自动：取 2%~98% 分位定标，偶发尖峰不参与；量程会随晃动幅度自适应扩大，
    // 剧烈晃动也能撑满画面且不削顶。
    const vals = [];
    for (const s of series) for (const p of s.pts) vals.push(p.v);
    vals.sort((a, b) => a - b);
    const pick = (f) => vals[Math.min(vals.length - 1, Math.max(0, Math.round((vals.length - 1) * f)))];
    min = pick(0.02); max = pick(0.98);
    if (!Number.isFinite(min) || !Number.isFinite(max)) { min = -1; max = 1; }
    if (min === max) { const d = Math.abs(min) * 0.05 || 1; min -= d; max += d; }
    const pd = (max - min) * 0.15;
    min -= pd; max += pd;
    // 最小跨度 0.8g：静止时噪声只占约 2.5%（画面很稳），
    // 轻微晃动约 25%（可见但不过度），剧烈晃动仍会自动扩量程撑满。
    const minSpan = unit === 'ms2' ? 8 : 0.8;
    if (max - min < minSpan) { const mid = (min + max) / 2; min = mid - minSpan / 2; max = mid + minSpan / 2; }

    // 量程慢速跟随：窗口滑动时 2%~98% 分位会小幅跳变，
    // 直接定标会让整幅画面抖动，这里做指数平滑跟随。
    const rk = 'r_' + suffix + (CHART_AC ? '_ac' : '');
    const pr = RANGE_SMOOTH[rk];
    if (pr) { min = pr.min + 0.2 * (min - pr.min); max = pr.max + 0.2 * (max - pr.max); }
    RANGE_SMOOTH[rk] = { min, max };
  }

  const t0 = series[0].pts[0].t;
  let t1 = t0;
  for (const s of series) t1 = Math.max(t1, s.pts[s.pts.length - 1].t);
  if (t1 <= t0) t1 = t0 + 1;
  const X = (t) => padL + ((t - t0) / (t1 - t0)) * cw;
  const Y = (v) => padT + ch - ((v - min) / (max - min)) * ch;

  ctx.font = '11px Consolas, monospace';
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  for (let i = 0; i <= 4; i++) {
    const v = min + ((max - min) * i) / 4;
    const y = Y(v);
    ctx.strokeStyle = i === 0 ? '#d8dfe9' : '#eef1f6';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
    ctx.fillStyle = '#8a94a6';
    ctx.fillText(fmtAxis(v, max - min), padL - 8, y);
  }

  // X 轴：相对时间（-10s … 现在）+ 竖向网格，与老师示波器的 -9s~0s 一致
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  const spanMs = t1 - t0;
  for (let i = 0; i <= 5; i++) {
    const t = t0 + (spanMs * i) / 5;
    const x = X(t);
    if (i > 0 && i < 5) {
      ctx.strokeStyle = '#f2f5fa'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + ch); ctx.stroke();
    }
    const secs = Math.round((t1 - t) / 1000);
    ctx.fillStyle = '#8a94a6';
    ctx.fillText(secs <= 0 ? '现在' : `-${secs}s`, x, padT + ch + 7);
  }

  // 三条曲线（各自颜色）——用二次贝塞尔画平滑曲线（穿过相邻点中点），
  // 比直线段折线视觉上更柔顺，接近示波器观感
  for (const s of series) {
    const c = AXIS_COLOR[s.ax];
    const n = s.pts.length;
    ctx.beginPath();
    ctx.moveTo(X(s.pts[0].t), Y(s.pts[0].v));
    if (n === 2) {
      ctx.lineTo(X(s.pts[1].t), Y(s.pts[1].v));
    } else {
      for (let i = 1; i < n - 1; i++) {
        const cx = X(s.pts[i].t), cy = Y(s.pts[i].v);
        const nx = X(s.pts[i + 1].t), ny = Y(s.pts[i + 1].v);
        ctx.quadraticCurveTo(cx, cy, (cx + nx) / 2, (cy + ny) / 2);
      }
      ctx.lineTo(X(s.pts[n - 1].t), Y(s.pts[n - 1].v));
    }
    ctx.strokeStyle = c; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.stroke();
    const last = s.pts[n - 1];
    ctx.beginPath(); ctx.arc(X(last.t), Y(last.v), 3.2, 0, Math.PI * 2);
    ctx.fillStyle = c; ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke();
  }

  // 左上角：三轴当前绝对值读数（去直流模式下仍显示绝对值）+ 采样点数
  ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.font = '12px "Microsoft YaHei", sans-serif';
  let lx = padL + 2;
  for (const s of series) {
    const txt = `${s.ax.toUpperCase()} ${fmtNum(s.lastAbs)}`;
    ctx.fillStyle = AXIS_COLOR[s.ax];
    ctx.fillText(txt, lx, 2);
    lx += ctx.measureText(txt).width + 14;
  }
  ctx.fillStyle = CHART_PAUSED ? '#e24b4a' : '#9aa5b5';
  ctx.fillText(`· 最近 ${series[0].pts.length} 点${CHART_AC ? ' · 去直流' : ''}${CHART_PAUSED ? ' · 已暂停' : ''}`, lx, 2);
}

/* 滑动平均：仅用历史值（因果滤波），窗口=n 点时噪声幅度降低约 √n 倍 */
function smooth(data, n) {
  const out = new Array(data.length);
  let sum = 0, cnt = 0;
  for (let i = 0; i < data.length; i++) {
    sum += data[i]; cnt++;
    if (i >= n) { sum -= data[i - n]; cnt--; }
    out[i] = sum / cnt;
  }
  return out;
}

function frame() {
  // 只在「实时监控」页绘制：其他页面画布不可见（尺寸为 0）。
  // 切回实时页时 showPage() 会把 needDraw 置回 true，立即补画。
  if (needDraw && S.page === 'live') { needDraw = false; drawMainChart(); }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
window.addEventListener('resize', () => { needDraw = true; invalidateCanvasRects(); });

// ---------------------------------------------------------------- 远程采集（第 2 周）
// 核心原则：只展示带 request_id 的新观测，绝不拿数据库里的旧值冒充本次结果。
let COLLECT = { current: null, mockDevice: false, reportPaused: false, timeoutMs: 8000 };

const pad2 = (n) => String(n).padStart(2, '0');
function fmtClock(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`;
}

/* 当前可用的下行通道：串口优先，其次 WiFi 轮询（拔掉 USB 也能下发） */
function downlinkLabel() {
  if (S.portOpen) return 'USB 串口';
  if (S.wifiDownlink) return 'WiFi 轮询';
  return null;
}

function renderCollectMode() {
  if (!els.collectMode) return;
  const kind = downlinkLabel();
  if (COLLECT.mockDevice) {
    els.collectMode.textContent = '模拟模式';
    els.collectMode.className = 'tag tag-sim';
  } else if (kind) {
    els.collectMode.textContent = '命令通道就绪 · ' + kind;
    els.collectMode.className = 'tag tag-ok';
  } else {
    els.collectMode.textContent = '命令通道不可用';
    els.collectMode.className = 'tag tag-warn';
  }
  if (els.btnReportToggle) {
    els.btnReportToggle.textContent = COLLECT.reportPaused ? '恢复周期上报' : '暂停周期上报';
  }
  if (els.collectChannel) {
    if (COLLECT.mockDevice) {
      els.collectChannel.textContent = '⚠ 模拟模式已开启：命令不经过真实串口，回执与观测由服务端自答（仅供联调，不代表实物执行）。';
    } else if (S.portOpen) {
      els.collectChannel.textContent = `命令通道：USB 串口 · 超时阈值 ${COLLECT.timeoutMs} ms`;
    } else if (S.wifiDownlink) {
      els.collectChannel.textContent = `命令通道：WiFi 轮询（板端定期来取命令）· 超时阈值 ${COLLECT.timeoutMs} ms —— 已拔掉 USB 也能下发。`;
    } else {
      els.collectChannel.textContent = '命令通道不可用：串口未打开，且开发板未通过 WiFi 来取命令。请连接设备，或检查固件的 WiFi 凭据。';
    }
  }
}

function renderCollect(req) {
  if (!els.collectSteps) return;
  if (!req) {
    els.collectReqId.textContent = '—';
    els.collectSteps.innerHTML = '';
    els.collectNote.textContent = '';
    els.collectObs.innerHTML = '<div class="obs-empty">尚未发起采集请求。</div>';
    els.collectSim.classList.add('hidden');
    return;
  }
  COLLECT.current = req;
  els.collectReqId.textContent = req.request_id;
  els.collectSim.classList.toggle('hidden', !req.simulated);

  const row = (label, ts, cls, extra) =>
    `<li class="${cls}"><span class="st-time">${ts ? fmtClock(ts) : ''}</span>${escHtml(label)}${extra ? ' · ' + escHtml(extra) : ''}</li>`;

  const rows = [];
  rows.push(row('已提交请求', req.created_at, 'done'));
  rows.push(row('已下发到设备', req.dispatched_at, req.dispatched_at ? 'done' : (req.status === 'failed' ? 'fail' : ''), req.error || ''));
  rows.push(row('设备已接收（回执）', req.acked_at, req.acked_at ? 'done' : '', req.ack_status ? 'ack=' + req.ack_status : ''));
  if (req.status === 'completed') rows.push(row('完成 · 收到本次新观测', req.completed_at, 'done'));
  else if (req.status === 'timeout') rows.push(row('超时 · 未收到新观测', req.timeout_at, 'fail'));
  else if (req.status === 'failed') rows.push(row('失败', req.created_at, 'fail'));
  else rows.push(row('等待本次新观测…', null, 'active'));

  els.collectSteps.innerHTML = rows.join('');
  els.collectNote.textContent = req.note || '';

  const o = req.observation;
  if (!o) {
    els.collectObs.innerHTML = (req.status === 'timeout' || req.status === 'failed')
      ? '<div class="obs-empty">本次<b>没有</b>收到新观测 —— 不会用数据库里的旧值代替。</div>'
      : '<div class="obs-empty">尚未收到本次新观测…</div>';
    return;
  }
  const f = o.fields || {};
  const num = (v) => (typeof v === 'number' ? v.toFixed(3) : (v == null ? '—' : v));
  const ck = o.checks || {};
  const mk = (label, key) => ck[key] === true
    ? `<span class="obs-check ok">✓ ${label}</span>`
    : ck[key] === false ? `<span class="obs-check no">✗ ${label}</span>` : '';
  els.collectObs.innerHTML = `
    <div class="obs-grid">
      <div class="obs-item"><div class="k">X 轴</div><div class="v">${num(f.acc_x_g)} g</div></div>
      <div class="obs-item"><div class="k">Y 轴</div><div class="v">${num(f.acc_y_g)} g</div></div>
      <div class="obs-item"><div class="k">Z 轴</div><div class="v">${num(f.acc_z_g)} g</div></div>
    </div>
    <div class="obs-meta">
      观测到达：<code>${fmtClock(o.recv_ts)}</code>　板端序号：<code>${o.seq == null ? '—' : o.seq}</code>　request_id：<code>${escHtml(req.request_id)}</code><br>
      ${mk('到达晚于下发', 'arrived_after_dispatch')}
      ${mk('序号递增（确为新采样）', 'seq_increased')}
      ${req.simulated ? '<span class="obs-check no">⚠ 模拟数据，非实物执行</span>' : ''}
    </div>`;
}

async function doCollect() {
  if (!els.btnCollect) return;
  els.btnCollect.disabled = true;
  els.btnCollect.textContent = '下发中…';
  try {
    const j = await (await fetch('/api/collect', { method: 'POST' })).json();
    if (j && j.request) renderCollect(j.request);
  } catch (_) { /* 交给 WS 推送 */ }
  setTimeout(() => {
    els.btnCollect.disabled = false;
    els.btnCollect.textContent = '采集一次最新数据';
  }, 600);
}

async function loadCollect() {
  try {
    const j = await (await fetch('/api/collect')).json();
    COLLECT.mockDevice = !!j.mockDevice;
    COLLECT.timeoutMs = j.timeoutMs || 8000;
    if (j.requests && j.requests.length) renderCollect(j.requests[0]);
    renderCollectMode();
  } catch (_) { /* 忽略 */ }
}

if (els.btnCollect) els.btnCollect.onclick = doCollect;
if (els.btnReportToggle) els.btnReportToggle.onclick = async () => {
  const action = COLLECT.reportPaused ? 'resume' : 'pause';
  els.btnReportToggle.disabled = true;
  try {
    const j = await (await fetch('/api/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    })).json();
    if (j.ok) COLLECT.reportPaused = !!j.reportPaused;
    else if (j.note) els.collectChannel.textContent = j.note;
  } catch (_) { /* 忽略 */ }
  els.btnReportToggle.disabled = false;
  renderCollectMode();
};

// ---------------------------------------------------------------- 教学求助（第 3 周）
// 原则：网页只显示「服务端确认过」的事实。
//   · 没收到服务端的求助事件 → 一律显示「暂无求助」，绝不凭空显示"对方已收到"
//   · 点「我已收到」后若命令通道不可用 → 明确提示"未送达"，不谎称对方已收到
let HELP = { data: null, channelReady: false };

const HELP_STATUS_TEXT = {
  idle: '暂无求助',
  received: '收到求助 · 等待回应',
  acknowledged: '已回应',
  cancelled: '已取消',
};

function renderHelpChannel() {
  if (!els.helpChannel) return;
  const d = HELP.data || {};
  const kind = HELP.channelReady ? (d.channelKind || (S.portOpen ? 'serial' : null)) : null;
  if (kind === 'serial') {
    els.helpChannel.textContent = '命令通道：USB 串口就绪 —— 回应会真实下发到开发板，板端会回执确认。';
  } else if (kind === 'wifi') {
    els.helpChannel.textContent = '命令通道：WiFi 轮询就绪 —— 回应会被开发板取走并回执确认（无需 USB 线）。';
  } else {
    els.helpChannel.textContent = '⚠ 命令通道不可用（串口未打开，开发板也未通过 WiFi 来取命令）：此时点「我已收到」不会送达开发板，板端不会显示「对方已收到」。';
  }
}

function renderHelp(h) {
  if (!els.helpTag) return;
  HELP.data = h || null;
  const d = h || {};
  const st = d.status || 'idle';

  els.helpTag.textContent = HELP_STATUS_TEXT[st] || '暂无求助';
  els.helpTag.className = 'tag' + (st === 'received' ? ' tag-warn' : st === 'acknowledged' ? ' tag-ok' : '');

  // 导航上的红点：有待回应的求助时提示
  if (els.helpBadge) els.helpBadge.classList.toggle('hidden', st !== 'received');

  // 告警区
  let cls = 'help-alert', icon = '·', title = '当前没有求助';
  let desc = '佩戴者按下开发板上的功能键后，这里会显示求助，并提示你回应。';
  if (st === 'received') {
    cls += ' warn'; icon = '!';
    title = '收到求助 · 请回应';
    desc = '佩戴者已在板端按键，板端 LED 快闪、屏幕显示「求助已发送」。点「我已收到」把回应送回开发板。';
  } else if (st === 'acknowledged') {
    cls += ' ok'; icon = '✓';
    if (d.ack_delivered === true) {
      title = '已回应 · 板端已确认';
      desc = '板端已回执：屏幕已显示「对方已收到」。';
    } else if (d.ack_delivered === false) {
      cls = 'help-alert warn'; icon = '!';
      title = '回应未被板端接受';
      desc = '板端回执：当前没有进行中的求助，未显示「对方已收到」。';
    } else {
      title = '回应已下发 · 等待板端回执';
      desc = '回应命令已写出串口，等待板端回执确认显示。';
    }
  } else if (st === 'cancelled') {
    icon = '×';
    title = '求助已取消';
    desc = '求助已结束（佩戴者按键取消，或查看者取消）。';
  }
  if (els.helpAlert) {
    els.helpAlert.className = cls;
    const ic = els.helpAlert.querySelector('.ha-icon');
    if (ic) ic.textContent = icon;
  }
  if (els.helpTitle) els.helpTitle.textContent = title;
  if (els.helpDesc) els.helpDesc.textContent = desc;

  // 按钮可用性
  if (els.btnHelpAck) els.btnHelpAck.disabled = (st !== 'received');
  if (els.btnHelpCancel) els.btnHelpCancel.disabled = !(st === 'received' || st === 'acknowledged');
  if (els.helpId) els.helpId.textContent = d.help_id || '—';
  if (els.helpNote) els.helpNote.textContent = d.note || '';

  // 状态时间线
  if (els.helpSteps) {
    if (st === 'idle') {
      els.helpSteps.innerHTML = '<li>尚无求助事件</li>';
    } else {
      const row = (label, ts, c, extra) =>
        `<li class="${c}"><span class="st-time">${ts ? fmtClock(ts) : ''}</span>${escHtml(label)}${extra ? ' · ' + escHtml(extra) : ''}</li>`;
      const rows = [];
      rows.push(row('板端按键 · 本地 LED/屏幕立即反馈（不依赖网络）', d.received_at, 'done'));
      rows.push(row('服务端收到求助（远端接收证据）', d.received_at, 'done'));
      if (d.ack_sent_at) rows.push(row('查看者回应 · 命令已下发', d.ack_sent_at, 'done'));
      else if (st === 'received') rows.push(row('等待查看者回应…', null, 'active'));
      if (d.ack_delivered === true) rows.push(row('板端回执 · 屏幕已显示「对方已收到」', d.ack_sent_at, 'done'));
      else if (d.ack_sent_at && d.ack_delivered == null) rows.push(row('等待板端回执…', null, 'active'));
      if (d.cancelled_at) rows.push(row('求助已取消', d.cancelled_at, 'done'));
      els.helpSteps.innerHTML = rows.join('');
    }
  }

  // 证据链
  if (els.helpEvidence) {
    if (st === 'idle') {
      els.helpEvidence.innerHTML = '<div class="obs-empty">尚无求助记录。</div>';
    } else {
      const skew = (d.board_ts && d.received_at) ? Math.round(d.received_at - d.board_ts) : null;
      const yes = (b) => b === true ? '<span class="obs-check ok">✓ 是</span>'
        : b === false ? '<span class="obs-check no">✗ 否</span>'
        : '<span class="obs-check">· 等待</span>';
      els.helpEvidence.innerHTML = `
        <div class="obs-grid">
          <div class="obs-item"><div class="k">本地反馈</div><div class="v">LED+屏幕</div></div>
          <div class="obs-item"><div class="k">服务端接收</div><div class="v">${d.received_at ? fmtClock(d.received_at) : '—'}</div></div>
          <div class="obs-item"><div class="k">板端时间偏差</div><div class="v">${skew == null ? '—' : (skew >= 0 ? '+' : '') + skew + 'ms'}</div></div>
        </div>
        <div class="obs-meta">
          help_id：<code>${escHtml(d.help_id || '—')}</code>　板端序号：<code>${d.seq == null ? '—' : d.seq}</code><br>
          回应命令已写出串口：${yes(d.ack_channel_ok)}　板端回执已显示「对方已收到」：${yes(d.ack_delivered)}
          ${d.mockDevice ? '<br><span class="obs-check no">⚠ 当前为模拟模式，未走真实串口</span>' : ''}
        </div>`;
    }
  }

  renderHelpChannel();
}

async function helpAction(action) {
  try {
    const j = await (await fetch('/api/help', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    })).json();
    if (j && j.help) renderHelp(j.help);
    else if (j && j.note && els.helpNote) els.helpNote.textContent = j.note;
  } catch (_) { /* 交给 WS 推送 */ }
}

// ---------------------------------------------------------------- 摄像头（OV2640）
const CAM = { streaming: false, hasFrame: false, frames: 0, seq: 0, size: null, bytes: 0, viewers: 0,
              hasSnapshot: false, snapshotAt: 0, snapshotSize: null, snapshotBytes: 0, timer: null };

async function camControl(action) {
  if (!els.camNote) return;
  els.camNote.textContent = action === 'start' ? '正在下发「开启画面」命令…' : '正在下发「停止」命令…';
  try {
    const d = await (await fetch('/api/cam', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    })).json();
    els.camNote.textContent = d.ok
      ? (action === 'start' ? '命令已送达板端，等待第一帧…' : '已下发停止命令。')
      : '⚠ ' + (d.note || '命令通道不可用，板端不会开始推流。');
    await loadCam();
  } catch (e) {
    els.camNote.textContent = '下发失败：' + e.message;
  }
}

async function loadCam() {
  try {
    const d = await (await fetch('/api/cam', { cache: 'no-store' })).json();
    CAM.streaming = !!d.streaming;
    CAM.hasFrame  = !!d.hasFrame;
    CAM.frames    = d.frames || 0;
    CAM.seq       = d.seq || 0;
    CAM.size      = d.size || null;
    CAM.bytes     = d.bytes || 0;
    CAM.viewers   = d.viewers || 0;
    CAM.hasSnapshot   = !!d.hasSnapshot;
    CAM.snapshotAt    = d.snapshotAt || 0;
    CAM.snapshotSize  = d.snapshotSize || null;
    CAM.snapshotBytes = d.snapshotBytes || 0;
    renderCam();
    resolveShotPending();
  } catch (_) { /* 网络抖动忽略 */ }
}

/* 抓拍是异步的：下发命令后要等板端抓完、编码、经链路回传。
 * 这里用「snapshotAt 是否变化」作为唯一判据 —— 变化了才算真拿到新帧，
 * 否则一律如实报超时，绝不显示成功。 */
let camShotPending = false;
let camShotTimer = null;
let camShotBaseline = 0;

function resolveShotPending() {
  if (!camShotPending) return;
  if (CAM.snapshotAt && CAM.snapshotAt !== camShotBaseline) {
    camShotPending = false;
    clearTimeout(camShotTimer);
    if (els.camNote) {
      els.camNote.textContent =
        `✅ 已抓到一张：${CAM.snapshotSize || '?'} · ${(CAM.snapshotBytes / 1024).toFixed(1)} KB`;
    }
  }
}

function renderCam() {
  if (!els.camTag) return;
  const live = CAM.streaming && CAM.hasFrame;

  els.camTag.textContent = live ? '实时' : (CAM.streaming ? '等待首帧' : '未开启');
  els.camTag.className   = 'tag' + (live ? ' tag-ok' : (CAM.streaming ? ' tag-warn' : ''));

  if (els.camView) {
    if (live) {
      // MJPEG：浏览器原生支持 multipart/x-mixed-replace，一个 <img> 就能看直播
      if (els.camView.getAttribute('src') !== '/api/cam.mjpg') els.camView.setAttribute('src', '/api/cam.mjpg');
      els.camView.classList.remove('hidden');
      if (els.camPlaceholder) els.camPlaceholder.classList.add('hidden');
    } else {
      if (els.camView.getAttribute('src')) els.camView.removeAttribute('src');  // 断开 MJPEG 连接
      els.camView.classList.add('hidden');
      if (els.camPlaceholder) els.camPlaceholder.classList.remove('hidden');
    }
  }

  if (els.btnCamStart) els.btnCamStart.disabled = CAM.streaming;
  if (els.btnCamStop)  els.btnCamStop.disabled  = !CAM.streaming;

  // 抓拍快照：与直播流分开展示（带时间戳参数，避免浏览器缓存旧图）
  if (els.camShot) {
    if (CAM.hasSnapshot) {
      const url = '/api/cam/snapshot.jpg?t=' + CAM.snapshotAt;
      if (els.camShot.getAttribute('src') !== url) els.camShot.setAttribute('src', url);
      els.camShot.classList.remove('hidden');
      if (els.camShotPlaceholder) els.camShotPlaceholder.classList.add('hidden');
      if (els.camShotTag) { els.camShotTag.textContent = CAM.snapshotSize || '已抓拍'; els.camShotTag.className = 'tag tag-ok'; }
      if (els.camShotDownload) { els.camShotDownload.setAttribute('href', url); els.camShotDownload.classList.remove('hidden'); }
      if (els.camShotInfo) {
        els.camShotInfo.textContent =
          `${CAM.snapshotSize || '?'} · ${(CAM.snapshotBytes / 1024).toFixed(1)} KB · ${fmtTime(CAM.snapshotAt)}`;
      }
    } else {
      els.camShot.classList.add('hidden');
      if (els.camShotPlaceholder) els.camShotPlaceholder.classList.remove('hidden');
      if (els.camShotTag) { els.camShotTag.textContent = '还没有抓拍'; els.camShotTag.className = 'tag'; }
      if (els.camShotDownload) els.camShotDownload.classList.add('hidden');
      if (els.camShotInfo) els.camShotInfo.textContent = '';
    }
  }

  if (els.camStats) {
    const rows = [
      ['状态',     live ? '实时画面' : (CAM.streaming ? '等待首帧' : '未开启')],
      ['已收帧数', CAM.frames],
      ['最新帧号', CAM.seq],
      ['分辨率',   CAM.size || '—'],
      ['单帧大小', CAM.bytes ? (CAM.bytes / 1024).toFixed(1) + ' KB' : '—'],
      ['观看者',   CAM.viewers],
    ];
    els.camStats.innerHTML = rows.map(([k, v]) =>
      `<div class="obs-cell"><span class="k">${escHtml(k)}</span><span class="v">${escHtml(String(v))}</span></div>`).join('');
  }
}

if (els.btnCamStart) els.btnCamStart.onclick = () => camControl('start');
if (els.btnCamStop)  els.btnCamStop.onclick  = () => camControl('stop');
if (els.btnCamShot) els.btnCamShot.onclick = async () => {
  if (camShotPending) return;                 // 防重复点击
  camShotBaseline = CAM.snapshotAt || 0;
  camShotPending  = true;
  if (els.camNote) {
    els.camNote.textContent = '抓拍中…板端会临时切到所选分辨率，拍完自动切回直播分辨率。';
  }
  try {
    const d = await (await fetch('/api/cam', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'shot',
        framesize: Number(els.camShotSize ? els.camShotSize.value : 10),
      }),
    })).json();
    if (!d.ok) {
      camShotPending = false;
      if (els.camNote) els.camNote.textContent = '⚠ ' + (d.note || '命令通道不可用，抓拍未送达板端。');
      return;
    }
    if (els.camNote) els.camNote.textContent = '已下发抓拍命令，等板端回传…';
    // 高分辨率帧（VGA 约 13KB、UXGA 更大）经链路回传需要时间，轮询等它
    camShotTimer = setTimeout(() => {
      if (!camShotPending) return;
      camShotPending = false;
      if (els.camNote) {
        els.camNote.textContent = '⚠ 超时：板端未回传新帧。请确认命令通道可用、板子在线。';
      }
    }, 15000);
    // 主动多查几次，比等 3 秒定时器更及时
    for (let i = 0; i < 8 && camShotPending; i++) {
      await new Promise((r) => setTimeout(r, 1200));
      await loadCam();
    }
  } catch (e) {
    camShotPending = false;
    if (els.camNote) els.camNote.textContent = '抓拍失败：' + e.message;
  }
};

if (els.btnCamApply) els.btnCamApply.onclick = async () => {
  if (els.camNote) els.camNote.textContent = '正在下发摄像头参数…';
  try {
    const d = await (await fetch('/api/cam', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'set',
        framesize: Number(els.camSize.value),
        quality:   Number(els.camQuality.value),
        fps:       Number(els.camFps.value),
      }),
    })).json();
    if (els.camNote) {
      els.camNote.textContent = d.ok
        ? '参数已下发到板端（画面会在下一帧生效）'
        : '⚠ ' + (d.note || '命令通道不可用，参数未送达板端。');
    }
  } catch (e) {
    if (els.camNote) els.camNote.textContent = '下发失败：' + e.message;
  }
};

// 停在摄像头页时定时刷新状态（画面本身由 MJPEG 推送，无需轮询）
setInterval(() => { if (S.page === 'cam') loadCam(); }, 3000);

if (els.btnHelpAck) els.btnHelpAck.onclick = () => helpAction('ack');
if (els.btnHelpCancel) els.btnHelpCancel.onclick = () => helpAction('cancel');
if (els.btnHelpReset) els.btnHelpReset.onclick = () => helpAction('reset');

async function loadHelp() {
  try {
    const j = await (await fetch('/api/help')).json();
    HELP.channelReady = !!(j.channel && j.channel.portOpen);
    renderHelp(j.help);
  } catch (_) { /* 忽略 */ }
}

// ---------------------------------------------------------------- 分页路由
// 单页应用 + hash 路由：地址栏 #live / #collect / #records，刷新不丢页面。
const PAGES = ['live', 'collect', 'help', 'cam', 'records', 'nl', 'voice', 'snap', 'prompts', 'sources', 'caps', 'outbox', 'metrics'];
function showPage(name) {
  if (!PAGES.includes(name)) name = 'live';
  S.page = name;
  document.querySelectorAll('.page').forEach((el) => el.classList.toggle('on', el.dataset.page === name));
  document.querySelectorAll('.pagetab').forEach((el) => el.classList.toggle('on', el.dataset.page === name));

  // 离开摄像头页时主动断开 MJPEG。
  // 否则 <img src="/api/cam.mjpg"> 会一直保持连接，浏览器在后台以推流帧率
  // 持续解码（板端也在白推流），占用主线程 —— 在实时监控页上就表现为卡顿。
  // 回到摄像头页时 loadCam() → renderCam() 会重新挂上 src，自动恢复画面。
  if (name !== 'cam' && els.camView && els.camView.getAttribute('src')) {
    els.camView.removeAttribute('src');
  }

  needDraw = true;   // 回到实时页时立即重画（隐藏期间画布尺寸为 0）
  invalidateCanvasRects();   // 页面切换会改变画布可见尺寸，缓存的 rect 需重测
  if (name === 'cam') loadCam();   // 进入摄像头页立即刷新一次状态
}
window.addEventListener('hashchange', () => showPage(location.hash.slice(1)));
showPage(location.hash.slice(1) || 'live');

// ---------------------------------------------------------------- 原始日志
/* 原始日志。
 *
 * 性能要点：每收到一帧就会有一条原始日志。若每次直接 appendChild 并给
 * scrollTop 赋值，浏览器必须为每次赋值做一次同步布局（forced reflow）——
 * 10Hz 下就是每秒十几次整页重排，这是实时页卡顿的第二个来源。
 * 改为：先入队，用 requestAnimationFrame 合并成一次批量写入（DocumentFragment），
 * 并且只在用户本来就贴着底部时才自动滚动（否则会打断向上翻阅历史）。 */
let rawPending = [];
let rawRaf = 0;
const RAW_DOM_MAX = 300;

function flushRaw() {
  rawRaf = 0;
  if (!rawPending.length) return;
  const el = els.rawLog;
  const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
  const frag = document.createDocumentFragment();
  for (const it of rawPending) {
    const div = document.createElement('div');
    div.className = 'line' + (it.ok ? ' ok' : ' err');
    div.innerHTML = `<span class="ts">${fmtTime(it.ts)}</span>${escHtml(it.text)}`;
    frag.appendChild(div);
  }
  rawPending = [];
  el.appendChild(frag);
  while (el.childElementCount > RAW_DOM_MAX) el.removeChild(el.firstChild);
  if (nearBottom) el.scrollTop = el.scrollHeight;
}

function appendRaw(ts, text, ok) {
  rawPending.push({ ts, text, ok });
  if (!rawRaf) rawRaf = requestAnimationFrame(flushRaw);
}
els.btnClearLog.onclick = () => { rawPending = []; els.rawLog.innerHTML = ''; };

// ---------------------------------------------------------------- 端口
async function loadPorts() {
  try {
    const d = await (await fetch('/api/ports')).json();
    const cur = els.portSelect.value;
    const list = d.ports || [];
    els.portSelect.innerHTML =
      '<option value="">自动识别…</option>' +
      list.map((p) => {
        const tag = p.score >= 100 ? ' ★ESP32' : p.score > 0 ? ' ·USB' : '';
        return `<option value="${escHtml(p.path)}">${escHtml(p.path)}${p.manufacturer ? ' — ' + escHtml(p.manufacturer) : ''}${tag}</option>`;
      }).join('');
    if (cur && list.some((p) => p.path === cur)) els.portSelect.value = cur;
  } catch (_) { /* 忽略 */ }
}
els.btnRefresh.onclick = loadPorts;

els.btnConnect.onclick = async () => {
  els.btnConnect.disabled = true;
  const old = els.btnConnect.textContent;
  els.btnConnect.textContent = '连接中…';
  try {
    await fetch('/api/connect', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        portPath: els.portSelect.value || null,
        baudRate: Number(els.baudSelect.value),
        autoDetect: !els.portSelect.value,
      }),
    });
  } finally {
    els.btnConnect.disabled = false;
    els.btnConnect.textContent = old;
  }
};

els.btnDisconnect.onclick = () => fetch('/api/disconnect', { method: 'POST' });
els.chkAuto.onchange = () => fetch('/api/config', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ autoReconnect: els.chkAuto.checked }),
});
els.chartUnit.onchange = () => { needDraw = true; };
els.chartRange.onchange = () => { needDraw = true; };
// 去直流开关：三轴叠到同一水平线，便于对比波形（默认开）
els.btnChartAC.classList.toggle('on', CHART_AC);
els.btnChartAC.textContent = CHART_AC ? '去直流 · 开' : '去直流';
els.btnChartAC.onclick = () => {
  CHART_AC = !CHART_AC;
  els.btnChartAC.classList.toggle('on', CHART_AC);
  els.btnChartAC.textContent = CHART_AC ? '去直流 · 开' : '去直流';
  needDraw = true;
};
// 波形暂停/继续
els.btnChartPause.onclick = () => {
  CHART_PAUSED = !CHART_PAUSED;
  els.btnChartPause.classList.toggle('on', CHART_PAUSED);
  els.btnChartPause.textContent = CHART_PAUSED ? '继续' : '暂停';
  needDraw = true;
};

// 水平归零：把当前 X/Y 记为水平基准；再点一次清除
els.btnLevelZero.onclick = () => {
  if (LEVEL_ZERO) { setLevelZero(null); return; }
  if (Number.isFinite(S.lastAx) && Number.isFinite(S.lastAy)) {
    setLevelZero({ x: S.lastAx, y: S.lastAy });
  } else if (els.levelCap) {
    els.levelCap.textContent = '尚未收到三轴数据，无法归零';
  }
};
updateLevelCap();

// ---------------------------------------------------------------- 诊断
els.btnDiag.onclick = async () => {
  els.diagOut.classList.remove('hidden');
  els.diagOut.textContent = '诊断中…';
  try {
    const d = await (await fetch('/api/diag')).json();
    const ports = (d.ports || []).map((p) =>
      p.error ? `    ${p.error}` : `    ${p.path}  ${p.manufacturer || ''}  vid=${p.vendorId || '-'}  score=${p.score}`
    ).join('\n') || '    （无）';
    els.diagOut.textContent = [
      `运行环境     ${d.runtime.node} / ${d.runtime.platform} / serialport ${d.serialportVersion}`,
      `当前串口     ${d.currentPort || '（未连接）'}   已打开=${d.portOpen ? '是' : '否'}   波特率=${d.baudRate}`,
      `已接收字节   ${d.bytesReceived}`,
      `报文统计     共 ${d.lines.total} 行 / 有效 ${d.lines.valid} / 无效 ${d.lines.invalid}`,
      d.lastOpenError ? `打开失败原因 ${d.lastOpenError}` : '',
      d.lastError ? `最近错误     ${d.lastError}` : '',
      '',
      '可用串口：',
      ports,
      '',
      '排查建议：',
      ...(d.hints && d.hints.length ? d.hints.map((h) => '    · ' + h) : ['    · 未发现明显问题']),
    ].filter((x) => x !== undefined && x !== '').join('\n');
  } catch (e) {
    els.diagOut.textContent = '诊断失败：' + e.message;
  }
};

// ---------------------------------------------------------------- 波特率探测
els.btnProbe.onclick = async () => {
  const portPath = els.portSelect.value || (S.device && S.device.path) || null;
  els.diagOut.classList.remove('hidden');
  if (!portPath) { els.diagOut.textContent = '请先选择一个串口（或让平台自动识别到设备）。'; return; }
  els.btnProbe.disabled = true;
  const old = els.btnProbe.textContent;
  els.btnProbe.textContent = '探测中…';
  try {
    const r = await (await fetch('/api/probe', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ portPath, ms: 1500 }),
    })).json();
    if (r.error) { els.diagOut.textContent = '探测失败：' + r.error; return; }
    const rows = r.results.map((x) => {
      const tail = x.error ? `打开失败: ${x.error}`
        : x.bytes > 0 ? `收到 ${x.bytes} 字节  ${(x.sample[0] || '').slice(0, 60)}`
        : '无数据';
      return `    ${String(x.baudRate).padStart(7)}  ${tail}`;
    }).join('\n');
    els.diagOut.textContent = [
      `串口 ${r.port} 波特率探测（每个波特率监听 ${r.ms}ms）：`,
      '',
      rows,
      '',
      r.nativeUsb
        ? '这是 Espressif 原生 USB 串口（VID 303A），波特率对它没有意义。各档「无数据」= 开发板当前没往该口发送内容。'
        : (r.suggestedBaudRate
          ? `建议波特率：${r.suggestedBaudRate} —— 已探测到数据。`
          : '所有波特率均无任何数据输出：可能未烧录程序、或程序未向串口输出。'),
    ].join('\n');
    if (r.suggestedBaudRate) els.baudSelect.value = String(r.suggestedBaudRate);
  } catch (e) {
    els.diagOut.textContent = '探测失败：' + e.message;
  } finally {
    els.btnProbe.disabled = false;
    els.btnProbe.textContent = old;
  }
};

// ---------------------------------------------------------------- 录制
els.btnRecord.onclick = async () => {
  if (!recording) {
    await fetch('/api/record', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'start' }),
    });
    recording = true;
    els.btnRecord.textContent = '停止并下载';
    els.btnRecord.classList.add('btn-primary');
    return;
  }
  const r = await (await fetch('/api/record', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'stop' }),
  })).json();
  recording = false;
  els.btnRecord.textContent = '开始记录';
  els.btnRecord.classList.remove('btn-primary');
  if (r.rows > 0 && r.file) {
    const a = document.createElement('a');
    a.href = `/api/record/download?file=${encodeURIComponent(r.file)}`;
    a.download = r.file;
    document.body.appendChild(a); a.click(); a.remove();
    els.chartHint.textContent = `已保存 ${r.rows} 条真实采样：${r.file}`;
  } else {
    els.chartHint.textContent = '录制期间没有收到任何设备数据，未生成文件。';
  }
};

// ---------------------------------------------------------------- 原始记录查询
async function loadDevices() {
  try {
    const d = await (await fetch('/api/devices')).json();
    const cur = els.deviceSelect.value;
    const list = (d.devices || []).filter((x) => x.count > 0);
    els.deviceSelect.innerHTML =
      '<option value="">本组设备</option>' +
      list.map((x) => `<option value="${escHtml(x.device_id)}">${escHtml(x.device_id)}（${x.count}）</option>`).join('');
    if (cur) els.deviceSelect.value = cur;
  } catch (_) { /* 忽略 */ }
}

async function queryRecords() {
  const dev = els.deviceSelect.value;
  const limit = Number(els.limitSelect.value) || 50;
  els.btnQuery.disabled = true;
  els.btnQuery.textContent = '查询中…';
  els.recordsTable.innerHTML = '<div class="empty">查询中…</div>';
  try {
    const url = `/api/records?limit=${limit}` + (dev ? `&device=${encodeURIComponent(dev)}` : '');
    const d = await (await fetch(url)).json();
    const rows = d.rows || [];
    if (!rows.length) {
      els.recordsTable.innerHTML = '<div class="empty">暂无真实记录（先让板端上报，或确认 WiFi 已推送到此服务）。</div>';
    } else {
      const keys = new Set();
      for (const r of rows) for (const k of Object.keys(r.fields || {})) keys.add(k);
      const fk = Array.from(keys).slice(0, 8);
      const head = `<tr><th>#</th><th>服务端接收时间</th><th>板端时间</th><th>偏差ms</th>${fk.map((k) => `<th>${escHtml(k)}</th>`).join('')}</tr>`;
      const body = rows.map((r) => {
        const f = r.fields || {};
        const skCls = r.skew_ms == null ? '' : (Math.abs(r.skew_ms) < 2000 ? 'ok' : 'warn');
        return `<tr><td>${r.seq}</td><td class="mono">${escHtml(r.recv_iso || '')}</td><td class="mono">${escHtml(r.board_iso || '—')}</td>` +
          `<td class="${skCls}">${r.skew_ms == null ? '—' : r.skew_ms}</td>` +
          fk.map((k) => `<td class="mono">${f[k] != null ? escHtml(String(f[k])) : ''}</td>`).join('') + '</tr>';
      }).join('');
      els.recordsTable.innerHTML = `<table class="rtable"><thead>${head}</thead><tbody>${body}</tbody></table>`;
    }
    els.btnCsv.href = `/api/records.csv?limit=${limit}` + (dev ? `&device=${encodeURIComponent(dev)}` : '');
  } catch (e) {
    els.recordsTable.innerHTML = '<div class="empty">查询失败：' + escHtml(e.message) + '</div>';
  } finally {
    els.btnQuery.disabled = false;
    els.btnQuery.textContent = '查询';
  }
}

els.btnQuery.onclick = queryRecords;
els.deviceSelect.onchange = queryRecords;
els.limitSelect.onchange = queryRecords;
loadDevices();
setInterval(loadDevices, 10000);

// ---------------------------------------------------------------- WebSocket
function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws`);

  ws.onmessage = (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch { return; }

    if (m.type === 'hello') {
      S.meta = Object.assign(S.meta, m.meta || {});
      clearAllData();
      S.connected = !!m.connected; S.live = !!m.live; S.transport = m.transport || null;
      S.portOpen = !!m.portOpen;
      S.wifiDownlink = !!m.wifiDownlink;
      S.downlinkKind = m.downlinkKind || null;
      S.device = m.device || null; S.deviceId = m.deviceId || null; S.deviceMac = m.deviceMac || null;
      S.deviceVerified = m.deviceVerified ?? null; S.expectedDeviceId = m.expectedDeviceId || null;
      S.lastDataAt = m.lastDataAt || null; S.boardTs = m.boardTs || null;
      S.boardIso = m.boardIso || null; S.seq = m.seq ?? null;
      if (m.config) {
        els.chkAuto.checked = !!m.config.autoReconnect;
        els.baudSelect.value = String(m.config.baudRate || 115200);
      }
      (m.raw || []).forEach((r) => appendRaw(r.ts, r.text, r.ok));
      if (m.fields && Object.keys(m.fields).length) renderSample(m.fields, m.lastDataAt);
      // 远程采集：恢复请求列表 / 模拟模式标记
      COLLECT.mockDevice = !!m.mockDevice;
      COLLECT.timeoutMs = m.collectTimeoutMs || 8000;
      COLLECT.reportPaused = !!m.reportPaused;
      if (m.requests && m.requests.length) renderCollect(m.requests[0]);
      renderCollectMode();
      // 教学求助：刷新页面后恢复当前状态
      HELP.channelReady = !!(m.help && m.help.channelReady);
      if (m.help) renderHelp(m.help);
      renderStatus();
      return;
    }

    if (m.type === 'status') {
      S.connected = !!m.connected; S.live = !!m.live; S.transport = m.transport || S.transport;
      S.portOpen = m.portOpen !== undefined ? !!m.portOpen : S.portOpen;
      S.wifiDownlink = m.wifiDownlink !== undefined ? !!m.wifiDownlink : S.wifiDownlink;
      S.downlinkKind = m.downlinkKind !== undefined ? m.downlinkKind : S.downlinkKind;
      S.device = m.device !== undefined ? m.device : S.device;
      S.deviceId = m.deviceId || S.deviceId; S.deviceMac = m.deviceMac || S.deviceMac;
      S.deviceVerified = m.deviceVerified ?? S.deviceVerified;
      S.expectedDeviceId = m.expectedDeviceId || S.expectedDeviceId;
      S.lastDataAt = m.lastDataAt !== undefined ? m.lastDataAt : S.lastDataAt;
      S.boardTs = m.boardTs || S.boardTs; S.boardIso = m.boardIso || S.boardIso;
      S.seq = m.seq ?? S.seq;
      S.stale = !!m.stale;
      S.reportPaused = !!m.reportPaused;
      COLLECT.reportPaused = !!m.reportPaused;
      // 串口状态变化会直接影响「回应能否送达」
      HELP.channelReady = !!m.portOpen;
      renderHelpChannel();
      if (m.config) {
        els.chkAuto.checked = !!m.config.autoReconnect;
        els.baudSelect.value = String(m.config.baudRate || 115200);
      }
      renderStatus();
      renderCollectMode();
      return;
    }

    if (m.type === 'sample') {
      S.stale = false; S.live = true;
      S.deviceId = m.device_id || S.deviceId; S.deviceMac = m.device_mac || S.deviceMac;
      S.deviceVerified = m.device_verified ?? S.deviceVerified;
      S.expectedDeviceId = m.expectedDeviceId || S.expectedDeviceId;
      S.boardTs = m.board_ts != null ? m.board_ts : S.boardTs;
      S.boardIso = m.board_iso || S.boardIso; S.seq = m.seq ?? S.seq;
      S.lastDataAt = m.ts || Date.now();
      renderSample(m.fields || {}, m.ts);
      renderStatus();
      return;
    }

    // 远程采集：请求状态变化（创建/下发/回执/完成/超时）
    if (m.type === 'collect') {
      renderCollect(m.request);
      return;
    }

    // 教学求助：状态变化（收到求助 / 回应下发 / 板端回执 / 取消）
    if (m.type === 'help') {
      HELP.channelReady = !!(m.help && m.help.channelReady);
      renderHelp(m.help);
      return;
    }

    if (m.type === 'stale') {
      S.live = false; S.stale = true;
      S.lastDataAt = m.lastDataAt || S.lastDataAt;
      S.boardTs = m.boardTs != null ? m.boardTs : S.boardTs;
      renderStatus();
      return;
    }

    if (m.type === 'cleared') {
      S.connected = false; S.live = false; S.stale = false; S.transport = null; S.device = null;
      S.deviceId = null; S.deviceMac = null; S.deviceVerified = null; S.expectedDeviceId = null;
      S.lastDataAt = null; S.boardTs = null; S.boardIso = null; S.seq = null; S.portOpen = false;
      clearAllData();
      renderStatus();
      return;
    }

    if (m.type === 'raw') { appendRaw(m.ts, m.text, m.ok); return; }
    // 服务端把原始日志按 250ms 合并成批，这里一次性入队（appendRaw 内部还会再合并到一帧）
    if (m.type === 'raw-batch') {
      for (const it of (m.items || [])) appendRaw(it.ts, it.text, it.ok);
      return;
    }
  };

  ws.onclose = () => {
    S.connected = false; S.live = false; S.device = null; S.lastDataAt = null; S.portOpen = false;
    clearAllData(); renderStatus();
    setTimeout(connect, 1500);
  };

  ws.onerror = () => { try { ws.close(); } catch (_) {} };
}

loadPorts();
setInterval(loadPorts, 4000);
renderStatus();
loadCollect();
renderCollectMode();
loadHelp();
connect();

})();
/* ---------- 第 4 周：语言助手页 ---------- */
(function initNl() {
  const NLJ = String.fromCharCode(10);
  const input = document.getElementById('nlInput');
  const btn = document.getElementById('nlSend');
  const out = document.getElementById('nlOut');
  if (!input || !btn || !out) return;
  function renderNl(d) {
    const L = [];
    L.push('[' + (d.mode || '?') + (d.fallback ? '，语言服务不可达→回退基线' : '') + '] 意图=' + d.intent + (d.tool ? '  工具=' + d.tool : ''));
    if (d.session_id) L.push('会话=' + d.session_id + '（' + (d.session_status || '?') + '）');
    L.push('');
    L.push(d.reply || '(无回复)');
    if (d.clarify && d.clarify.length) {
      L.push(''); L.push('可选操作：' + d.clarify.join(' ／ '));
      // 第 6 周：澄清可二选一 / 重新输入 / 停止
      showClarify(d.session_id);
    } else { hideClarify(); }
    const e = d.evidence || null;
    if (e) {
      if (e.value && Object.keys(e.value).length) { L.push(''); L.push('证据数值：' + JSON.stringify(e.value)); }
      L.push('来源：' + (e.device_id || '?') + '  seq=' + (e.seq != null ? e.seq : (e.request_id || '?')));
      if (e.observed_at) L.push('采集时间：' + e.observed_at);
      if (e.received_at) L.push('接收时间：' + e.received_at + (e.age_s != null ? '（' + e.age_s + 's 前）' : ''));
      if (e.stale) L.push('状态：未更新（保留最后一次成功采集的值与原时间）');
      if (e.stage) L.push('请求状态：' + e.stage + (e.observation ? '（本次新观测已回传）' : '（未收到新观测）'));
      if (e.missing) L.push('状态：无该传感源的已保存记录');
    }
    out.textContent = L.join(NLJ);
  }
  async function send() {
    const text = (input.value || '').trim();
    if (!text) return;
    out.textContent = '思考中…';
    try {
      const r = await fetch('/api/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
      renderNl(await r.json());
    } catch (err) { out.textContent = '请求失败：' + err; }
  }
  btn.addEventListener('click', send);
  input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') send(); });

  /* 第 6 周：澄清选项 / 停止按钮（有限多轮上下文） */
  const row = document.getElementById('nlClarifyRow');
  function hideClarify() { if (row) row.classList.add('hidden'); }
  function showClarify(sid) {
    if (!row) return;
    row.classList.remove('hidden');
    row.dataset.sid = sid || '';
  }
  async function clarifyAct(body) {
    const sid = row ? row.dataset.sid : '';
    if (!sid) return;
    out.textContent = '处理中…';
    try {
      const r = await fetch('/api/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ session_id: sid }, body)) });
      renderNl(await r.json());
    } catch (err) { out.textContent = '请求失败：' + err; }
  }
  const c1 = document.getElementById('nlChoice1');
  const c2 = document.getElementById('nlChoice2');
  const cs = document.getElementById('nlStop');
  if (c1) c1.addEventListener('click', () => clarifyAct({ choice: 1 }));
  if (c2) c2.addEventListener('click', () => clarifyAct({ choice: 2 }));
  if (cs) cs.addEventListener('click', async () => {
    const sid = row ? row.dataset.sid : '';
    if (!sid) return;
    try {
      const r = await fetch('/api/voice/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session_id: sid }) });
      const d = await r.json();
      out.textContent = d.ok ? '已停止本会话。迟到结果将被隔离，不会播报或执行。' : ('停止失败：' + (d.error || ''));
      hideClarify();
    } catch (err) { out.textContent = '请求失败：' + err; }
  });
})();


/* ---------- 第 5 周：语音助手页（按键说话 → 识别 → 任务 → 播报） ---------- */
(function initVoice() {
  const btn = document.getElementById('btnTalk');
  const stopBtn = document.getElementById('btnSpeakStop');
  const out = document.getElementById('voiceOut');
  const loc = document.getElementById('voiceLoc');
  const stages = document.getElementById('voiceStages');
  if (!btn || !out) return;
  const NLJ = String.fromCharCode(10);

  function setStage(name, err) {
    for (const el of stages.querySelectorAll('.vstage')) {
      el.classList.toggle('on', el.dataset.s === name && !err);
      el.classList.toggle('err', el.dataset.s === name && !!err);
    }
  }

  // 能力清单：识别/合成运行在哪一端，如实展示
  fetch('/api/voice/capabilities').then((r) => r.json()).then((c) => {
    if (loc) loc.textContent = '识别=' + (c.asr.server ? '服务端授权服务' : '浏览器近端（Web Speech）') +
      '，播报=' + (c.tts.server ? '服务端授权服务' : '浏览器近端合成');
  }).catch(() => { if (loc) loc.textContent = '未知'; });

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null, listening = false, finalText = '';

  function speak(d) {
    // 优先服务端音频；否则浏览器近端合成（位置如实标注）
    setStage('speaking');
    stopBtn.disabled = false;
    const done = () => { stopBtn.disabled = true; setStage(null); };
    if (d.tts && d.tts.url) {
      const a = new Audio(d.tts.url);
      a.onended = done; a.onerror = done;
      a.play().catch(done);
      stopBtn.onclick = () => { a.pause(); done(); };
    } else if (window.speechSynthesis) {
      const u = new SpeechSynthesisUtterance(d.reply || '');
      u.lang = 'zh-CN';
      u.onend = done; u.onerror = done;
      speechSynthesis.speak(u);
      stopBtn.onclick = () => { speechSynthesis.cancel(); done(); };
    } else { done(); }
  }

  function renderVoice(d) {
    const L = [];
    L.push('阶段=' + d.stage + (d.voice_id ? '  voice_id=' + d.voice_id : ''));
    if (d.session_id) L.push('会话=' + d.session_id + (d.session_status ? '（' + d.session_status + '）' : ''));
    if (d.transcript) L.push('识别文本：' + d.transcript);
    L.push('');
    L.push(d.reply || '(无回复)');
    // 第 6 周：语音澄清同样可二选一 / 停止
    if (d.task && d.task.intent === 'clarify' && d.task.session_id) showVoiceClarify(d.task.session_id);
    else hideVoiceClarify();
    if (d.task && d.task.evidence) {
      const e = d.task.evidence;
      L.push('');
      L.push('证据：' + JSON.stringify(e.value || e.observation || { stage: e.stage || null, request_id: e.request_id || null }));
      if (e.observed_at) L.push('采集时间：' + e.observed_at);
      if (e.stale) L.push('状态：未更新（保留原采集时间）');
    }
    if (d.tts) L.push('播报位置：' + (d.tts.location || '?') + (d.tts.available ? '' : '（不可用：' + (d.tts.error || d.tts.note || '') + '）'));
    out.textContent = L.join(NLJ);
  }

  async function submitTranscript(text) {
    setStage('executing');
    try {
      const r = await fetch('/api/voice/transcript', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transcript: text, source: 'browser-mic' }),
      });
      const d = await r.json();
      renderVoice(d);
      if (d.stage === 'done') speak(d); else setStage(null);
    } catch (err) {
      out.textContent = '请求失败：' + err + '（文字入口仍可用）';
      setStage('executing', true);
    }
  }

  if (!SR) {
    btn.disabled = true;
    btn.title = '当前浏览器不支持 Web Speech 识别，请使用「语言助手」页的文字输入';
    out.textContent = '当前浏览器不支持近端语音识别。请使用「语言助手」页文字输入；或配置服务端授权识别服务后走 /api/voice/ask。';
    return;
  }

  function start() {
    if (listening) return;
    finalText = '';
    rec = new SR();
    rec.lang = 'zh-CN';
    rec.interimResults = true;
    rec.continuous = false;
    listening = true;
    btn.classList.add('rec');
    setStage('recording');
    out.textContent = '正在录音…松开按钮结束。';
    rec.onresult = (ev) => {
      let interim = '';
      for (const r of ev.results) { if (r.isFinal) finalText += r[0].transcript; else interim += r[0].transcript; }
      out.textContent = '识别中：' + (finalText || interim);
      setStage('recognizing');
    };
    rec.onerror = (ev) => {
      listening = false; btn.classList.remove('rec');
      const why = ev.error === 'no-speech' ? '没有听到语音（无声）' : ('识别失败：' + ev.error);
      out.textContent = why + '。请重试，或改用文字输入。';
      setStage('recognizing', true);
    };
    rec.onend = () => {
      listening = false; btn.classList.remove('rec');
      if (finalText.trim()) submitTranscript(finalText.trim());
      else if (!out.textContent.startsWith('识别失败') && !out.textContent.startsWith('没有听到')) {
        out.textContent = '没有听清有效语句。请再说一次，或改用文字输入。';
        setStage('recognizing', true);
      }
    };
    try { rec.start(); } catch (_) { listening = false; btn.classList.remove('rec'); }
  }
  function stop() { if (listening && rec) { try { rec.stop(); } catch (_) {} } }

  btn.addEventListener('mousedown', start);
  btn.addEventListener('mouseup', stop);
  btn.addEventListener('mouseleave', stop);
  btn.addEventListener('touchstart', (e) => { e.preventDefault(); start(); });
  btn.addEventListener('touchend', (e) => { e.preventDefault(); stop(); });

  /* 第 6 周：语音澄清选项与停止（执行中取消 → 迟到结果隔离；播报中停止 → 前端 cancel） */
  const vrow = document.getElementById('voiceClarifyRow');
  function hideVoiceClarify() { if (vrow) vrow.classList.add('hidden'); }
  function showVoiceClarify(sid) { if (vrow) { vrow.classList.remove('hidden'); vrow.dataset.sid = sid; } }
  async function voiceClarify(body) {
    const sid = vrow ? vrow.dataset.sid : '';
    if (!sid) return;
    setStage('executing');
    try {
      const r = await fetch('/api/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ session_id: sid }, body)) });
      const d = await r.json();
      if (d.ok === false) { out.textContent = d.error || '会话不可用'; hideVoiceClarify(); setStage(null); return; }
      renderVoice({ stage: 'done', reply: d.reply, task: d, session_id: d.session_id, session_status: d.session_status, tts: { location: 'browser', available: true } });
      if (d.intent !== 'clarify') speak({ reply: d.reply, tts: null });
    } catch (err) { out.textContent = '请求失败：' + err; }
  }
  const vc1 = document.getElementById('voiceChoice1');
  const vc2 = document.getElementById('voiceChoice2');
  const vs = document.getElementById('voiceStop');
  if (vc1) vc1.addEventListener('click', () => voiceClarify({ choice: 1 }));
  if (vc2) vc2.addEventListener('click', () => voiceClarify({ choice: 2 }));
  if (vs) vs.addEventListener('click', async () => {
    const sid = vrow ? vrow.dataset.sid : '';
    if (window.speechSynthesis) speechSynthesis.cancel();
    if (!sid) { setStage(null); return; }
    try {
      const r = await fetch('/api/voice/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session_id: sid }) });
      const d = await r.json();
      out.textContent = d.ok ? '已停止。迟到结果将被隔离，不会重新播报或触发动作。' : ('停止失败：' + (d.error || ''));
    } catch (err) { out.textContent = '请求失败：' + err; }
    hideVoiceClarify(); setStage(null);
  });
})();

/* ---------- 第 7 周：环境快照页 ---------- */
(function initSnap() {
  const btn = document.getElementById('btnSnap');
  const status = document.getElementById('snapStatus');
  const view = document.getElementById('snapView');
  const meta = document.getElementById('snapMeta');
  const list = document.getElementById('snapList');
  if (!btn || !view) return;
  const NLJ = String.fromCharCode(10);
  const STATUS_CN = { capturing: '采集中…', completed: '采集成功', failed: '采集失败', timeout: '超时（未收到本次图像）' };
  let current = null;

  function render(s) {
    if (!s) return;
    current = s.request_id;
    status.textContent = STATUS_CN[s.status] || s.status;
    if (s.has_image && s.image_url) {
      view.innerHTML = '<img alt="环境快照" src="' + s.image_url + '?t=' + (s.recv_ts || 0) + '" style="max-width:100%;border-radius:8px" />';
    } else if (s.status === 'capturing') {
      view.innerHTML = '<div class="empty">正在等待板端回传本次快照…</div>';
    } else {
      view.innerHTML = '<div class="empty">' + (STATUS_CN[s.status] || s.status) + '：本次没有可用图像（不以旧图冒充）。</div>';
    }
    const L = [];
    L.push('request_id=' + s.request_id + '  来源=' + (s.source || 'live'));
    L.push('状态=' + s.status + (s.error ? '  原因=' + s.error : ''));
    if (s.board_iso || s.board_ts) L.push('采集时间：' + (s.board_iso || new Date(s.board_ts).toISOString()));
    if (s.recv_ts) L.push('服务端接收：' + new Date(s.recv_ts).toISOString());
    if (s.size) L.push('尺寸：' + s.size + '  字节：' + s.bytes);
    if (s.usability) L.push('可用性预检（' + s.usability.method + '，非模型）：' + (s.usability.usable ? '可用' : '疑似不可用 — ' + (s.usability.reason || '')));
    if (s.late_frame) L.push('⚠ 收到迟到帧：已隔离留痕，不改写本次终态。');
    if (s.note) L.push(s.note);
    meta.textContent = L.join(NLJ);
    // 第 8 周：采集成功后可做模型推理（未配置模型时如实提示）
    const vbtn = document.getElementById('btnAnalyze');
    if (vbtn) { vbtn.disabled = s.status !== 'completed' || !s.has_image; vbtn.dataset.rid = s.request_id; }
  }

  async function refreshList() {
    try {
      const d = await (await fetch('/api/snapshot')).json();
      list.innerHTML = (d.snapshots || []).map((s) =>
        '<div class="snap-item">' + (s.has_image ? '<a href="' + s.image_url + '" target="_blank">' + s.request_id + '</a>' : s.request_id) +
        ' · ' + (STATUS_CN[s.status] || s.status) + ' · ' + (s.source || 'live') + (s.board_iso ? ' · ' + s.board_iso : '') + '</div>'
      ).join('') || '<div class="empty">暂无快照记录</div>';
    } catch (_) {}
  }

  btn.addEventListener('click', async () => {
    status.textContent = '提交中…';
    try {
      const d = await (await fetch('/api/snapshot', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json();
      render(d.request);
      // 轮询本次请求直至终态（WS 也会推，双保险）
      const rid = d.request.request_id;
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 400));
        const cur = (await (await fetch('/api/snapshot/' + rid)).json()).snapshot;
        if (cur) { render(cur); if (cur.status !== 'capturing') break; }
      }
      refreshList();
    } catch (err) { status.textContent = '请求失败：' + err; }
  });

  const replayBtn = document.getElementById('btnReplay');
  const replayFile = document.getElementById('replayFile');
  if (replayBtn) replayBtn.addEventListener('click', async () => {
    const f = replayFile && replayFile.files && replayFile.files[0];
    if (!f) { meta.textContent = '请先选择一张 JPEG 图像。'; return; }
    const reader = new FileReader();
    reader.onload = async () => {
      const b64 = String(reader.result).split(',')[1] || '';
      try {
        const d = await (await fetch('/api/snapshot/replay', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jpeg_b64: b64, captured_at: new Date(f.lastModified).toISOString(), note: '课堂授权回放图像' }) })).json();
        if (d.ok) { render(d.snapshot); refreshList(); } else meta.textContent = '回放上传失败：' + (d.error || '');
      } catch (err) { meta.textContent = '请求失败：' + err; }
    };
    reader.readAsDataURL(f);
  });

  refreshList();
})();

/* ---------- 第 8 周：视觉推理反馈（快照页内） ---------- */
(function initVision() {
  const btn = document.getElementById('btnAnalyze');
  const out = document.getElementById('visionOut');
  const row = document.getElementById('visionCorrectRow');
  if (!btn || !out) return;
  const NLJ = String.fromCharCode(10);
  let lastAid = null;

  function renderVision(d) {
    const L = [];
    if (!d.ok) { out.textContent = d.error || '推理失败'; return; }
    const r = d.result || {};
    lastAid = d.analysis_id || null;
    L.push('analysis_id=' + d.analysis_id + '  运行位置=' + (r.location || '?'));
    L.push('判定=' + r.verdict + (r.label ? '  标签=' + r.label : '') + (r.score != null ? '  原始分数=' + r.score + '（' + r.score_type + '，未经校准）' : ''));
    if (r.model_version) L.push('模型版本=' + r.model_version);
    L.push('');
    L.push(d.reply || '');
    out.textContent = L.join(NLJ);
    if (row) row.classList.toggle('hidden', !(r.verdict === 'accepted' || r.verdict === 'rejected'));
  }

  btn.addEventListener('click', async () => {
    const rid = btn.dataset.rid;
    if (!rid) return;
    out.textContent = '推理中…';
    try {
      const d = await (await fetch('/api/vision/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ request_id: rid }) })).json();
      renderVision(d);
    } catch (err) { out.textContent = '请求失败：' + err; }
  });

  async function correct(label) {
    if (!lastAid) return;
    try {
      const d = await (await fetch('/api/vision/correct', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ analysis_id: lastAid, corrected_label: label, note: '用户人工纠正' }) })).json();
      out.textContent = d.ok ? (d.analysis.reply + NLJ + '（原模型结果保留，用于失败样例对照）') : ('纠正失败：' + (d.error || ''));
      if (row) row.classList.add('hidden');
    } catch (err) { out.textContent = '请求失败：' + err; }
  }
  const cu = document.getElementById('btnCorrectUsable');
  const co = document.getElementById('btnCorrectOccluded');
  if (cu) cu.addEventListener('click', () => correct('usable'));
  if (co) co.addEventListener('click', () => correct('occluded'));
})();

/* ---------- 第 9 周：主动询问页 + 首轮测试 ---------- */
(function initPrompts() {
  const list = document.getElementById('promptList');
  const badge = document.getElementById('promptBadge');
  if (!list) return;
  const NLJ = String.fromCharCode(10);
  const STATUS_CN = { pending: '等待回应', confirmed: '已确认重拍', ignored: '已忽略', expired: '已过期' };

  async function refresh() {
    try {
      const d = await (await fetch('/api/prompts')).json();
      const items = d.prompts || [];
      const pending = (d.pending || []).length;
      if (badge) { badge.textContent = pending || ''; badge.classList.toggle('hidden', !pending); }
      list.innerHTML = items.map((p) => {
        const btns = p.status === 'pending'
          ? '<button data-act="confirm" data-id="' + p.prompt_id + '">确认重拍</button> <button data-act="ignore" data-id="' + p.prompt_id + '">忽略</button>'
          : '';
        return '<div class="snap-item">' + p.question + ' · ' + (STATUS_CN[p.status] || p.status) +
          ' · 触发=' + p.trigger + (p.followup_request_id ? ' · 重拍=' + p.followup_request_id : '') + ' ' + btns + '</div>';
      }).join('') || '<div class="empty">暂无主动询问。</div>';
      for (const b of list.querySelectorAll('button[data-act]')) {
        b.addEventListener('click', async () => {
          await fetch('/api/prompts/respond', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ prompt_id: b.dataset.id, action: b.dataset.act }) });
          refresh();
        });
      }
    } catch (_) {}
  }

  const btn = document.getElementById('btnTestRun');
  const out = document.getElementById('testRunOut');
  if (btn) btn.addEventListener('click', async () => {
    out.textContent = '测试运行中…';
    try {
      const d = await (await fetch('/api/test-run', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ round: 1, cases: ['T01b', 'T03', 'T04', 'T05', 'T06', 'T08'] }) })).json();
      const L = ['run_id=' + d.run_id + '  版本=' + d.version,
        '汇总：' + d.summary.passed + ' 通过 / ' + d.summary.failed + ' 失败 / ' + d.summary.skipped + ' 跳过（共 ' + d.summary.total + '）', ''];
      for (const r of d.results) {
        L.push((r.pass ? '✓' : (r.skip ? '○' : '✗')) + ' ' + r.case + '（' + r.ms + 'ms）');
        L.push('  预期：' + r.expected);
        L.push('  实际：' + r.actual + (r.skip ? '（跳过：' + r.skip + '）' : ''));
      }
      out.textContent = L.join(NLJ);
    } catch (err) { out.textContent = '请求失败：' + err; }
  });

  refresh();
  setInterval(refresh, 5000);

  /* 第 12 周：偏好管理（关闭/稍后/恢复默认/回退/清除反馈） */
  const prefOut = document.getElementById('prefOut');
  async function refreshPrefs() {
    if (!prefOut) return;
    try {
      const d = await (await fetch('/api/preferences')).json();
      const NLJ3 = String.fromCharCode(10);
      const L = ['当前偏好（版本 v' + d.version + '）：' + JSON.stringify(d.preferences)];
      if (d.snooze_until && Object.keys(d.snooze_until).length) {
        for (const [k, t] of Object.entries(d.snooze_until)) {
          if (t > Date.now()) L.push('稍后：' + k + ' 至 ' + new Date(t).toISOString());
        }
      }
      L.push('最近反馈：' + (d.feedback.length ? d.feedback.slice(0, 5).map((f) => f.action + (f.key ? '(' + f.key + ')' : '')).join('、') : '无'));
      L.push('历史版本：' + d.history.slice(0, 8).map((h) => 'v' + h.version).join(' ← '));
      prefOut.textContent = L.join(NLJ3);
      const sel = document.getElementById('prefRollbackVer');
      if (sel) sel.innerHTML = d.history.map((h) => '<option value="' + h.version + '">v' + h.version + '（' + (h.reason || '') + '）</option>').join('');
    } catch (_) {}
  }
  async function prefAct(body) {
    try {
      await fetch('/api/preferences', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      refreshPrefs(); refresh();
    } catch (_) {}
  }
  const pOff = document.getElementById('btnPrefOff');
  const pSnooze = document.getElementById('btnPrefSnooze');
  const pReset = document.getElementById('btnPrefReset');
  const pRollback = document.getElementById('btnPrefRollback');
  const pClear = document.getElementById('btnPrefClear');
  if (pOff) pOff.addEventListener('click', () => prefAct({ action: 'set', key: 'retake_prompt', value: false, reason: '这次不用提醒' }));
  if (pSnooze) pSnooze.addEventListener('click', () => prefAct({ action: 'snooze', key: 'retake_prompt', ms: 60000 }));
  if (pReset) pReset.addEventListener('click', () => prefAct({ action: 'reset' }));
  if (pRollback) pRollback.addEventListener('click', () => {
    const sel = document.getElementById('prefRollbackVer');
    if (sel && sel.value) prefAct({ action: 'rollback', version: Number(sel.value) });
  });
  if (pClear) pClear.addEventListener('click', () => prefAct({ action: 'clear_feedback' }));
  refreshPrefs();
})();

/* ---------- 第 10 周：多源状态页 ---------- */
(function initSources() {
  const grid = document.getElementById('sourcesGrid');
  if (!grid) return;
  const CN = { imu: '惯性（IMU）', gnss: '定位（GNSS）', network: '网络', vision: '视觉' };
  const STATE_CN = { not_attempted: '未尝试', fresh: '成功（新鲜）', stale: '陈旧（保留旧值）', no_fix: '无有效解', failed: '失败' };
  const STATE_CLS = { not_attempted: 'st-none', fresh: 'st-ok', stale: 'st-stale', no_fix: 'st-warn', failed: 'st-err' };

  function fmtAge(ms) {
    if (ms == null) return '—';
    if (ms < 1000) return ms + ' ms';
    if (ms < 60000) return (ms / 1000).toFixed(1) + ' s';
    return (ms / 60000).toFixed(1) + ' min';
  }

  async function refresh() {
    try {
      const d = await (await fetch('/api/sources')).json();
      grid.innerHTML = Object.values(d.sources || {}).map((s) => {
        const val = s.last_value ? JSON.stringify(s.last_value) : '（无有效值，不补造）';
        return '<div class="source-card ' + (STATE_CLS[s.state] || '') + '">' +
          '<div class="src-head"><b>' + (CN[s.source] || s.source) + '</b><span class="src-state">' + (STATE_CN[s.state] || s.state) + '</span></div>' +
          '<div class="src-kv">数据年龄：' + fmtAge(s.age_ms) + '（新鲜阈值 ' + fmtAge(s.fresh_ms) + '）</div>' +
          '<div class="src-kv">观测时间：' + (s.observed_at ? new Date(s.observed_at).toISOString() : '—') + '</div>' +
          '<div class="src-kv">最后有效值：' + val + '</div>' +
          (s.last_observed_at ? '<div class="src-kv">最后有效观测：' + new Date(s.last_observed_at).toISOString() + '</div>' : '') +
          (s.error ? '<div class="src-kv">错误：' + s.error + '</div>' : '') +
          (s.note ? '<div class="src-note">' + s.note + '</div>' : '') +
          '<div class="src-kv">来源：' + s.source_kind + ' · 尝试 ' + s.attempts + ' 次 · 补传 ' + s.backfill_count + ' 条</div>' +
          '</div>';
      }).join('');
    } catch (_) {}
  }
  refresh();
  setInterval(refresh, 2000);

  /* 第 11 周：三层上下文对照（观测 → 派生状态 → 交互决策） */
  const ctxOut = document.getElementById('contextOut');
  if (ctxOut) {
    const NLJ2 = String.fromCharCode(10);
    async function refreshCtx() {
      try {
        const d = await (await fetch('/api/context')).json();
        const L = ['规则版本=' + d.rules_version + '  时间窗=' + d.decision.window_ms + 'ms', '',
          '【交互决策】' + d.decision.summary];
        if (d.decision.questions && d.decision.questions.length) {
          L.push(''); L.push('待确认追问：');
          for (const q of d.decision.questions) L.push('  · ' + q);
        }
        L.push(''); L.push('【派生状态】（basis: observation=观测推断 / model=模型推断）');
        for (const [k, v] of Object.entries(d.derived || {})) {
          L.push('  ' + k + '=' + JSON.stringify(v.value) + '  basis=' + v.basis + (v.stale ? '  [陈旧]' : '') + (v.no_fix ? '  [no_fix]' : '') + '  规则=' + v.rule);
        }
        L.push(''); L.push('【原始观测】');
        for (const [k, v] of Object.entries(d.observations || {})) {
          L.push('  ' + k + ': ' + v.state + (v.age_ms != null ? '  年龄=' + v.age_ms + 'ms' : '') + '  来源=' + v.source_kind + (v.in_window ? '' : '  [超窗]'));
        }
        ctxOut.textContent = L.join(NLJ2);
      } catch (_) {}
    }
    refreshCtx();
    setInterval(refreshCtx, 3000);
  }
})();

/* ---------- 第 13 周：能力与运行位置页 ---------- */
(function initCaps() {
  const grid = document.getElementById('capsGrid');
  const tag = document.getElementById('capOfflineTag');
  if (!grid) return;
  const LOC_CN = { device: '设备端', edge: '近端边缘', server: '服务器' };

  async function refresh() {
    try {
      const d = await (await fetch('/api/capabilities')).json();
      if (tag) tag.textContent = d.simulatedOffline ? '⚠ 模拟断外网中' : '联网正常';
      grid.innerHTML = (d.capabilities || []).map((c) =>
        '<div class="source-card ' + (c.available ? 'st-ok' : 'st-err') + '">' +
        '<div class="src-head"><b>' + c.desc + '</b><span class="src-state">' + (c.available ? '可用' : '不可用') + '</span></div>' +
        '<div class="src-kv">位置：' + (LOC_CN[c.location] || c.location) + (c.network ? ' · 依赖外网' : ' · 离线可用') + '</div>' +
        '<div class="src-kv">验证：' + (c.verified ? '已验证' : '待补验') + '</div>' +
        '<div class="src-note">' + (c.note || '') + '</div></div>'
      ).join('');
      const inf = await (await fetch('/api/device-inference')).json();
      const out = document.getElementById('inferOut');
      if (out) out.textContent = (inf.records || []).map((r) =>
        r.id + ' · ' + r.device + ' · ' + r.model + ' · ' + (LOC_CN[r.location] || r.location) +
        ' · label=' + r.label + ' score=' + r.score + ' · ' + r.latency_ms + 'ms · verified=' + r.verified + '\n  ' + r.note
      ).join('\n') || '暂无记录。';
    } catch (_) {}
  }
  const off = document.getElementById('btnSimOffline');
  const on = document.getElementById('btnSimOnline');
  if (off) off.addEventListener('click', async () => { await fetch('/api/capabilities/simulate-offline', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"offline":true}' }); refresh(); });
  if (on) on.addEventListener('click', async () => { await fetch('/api/capabilities/simulate-offline', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"offline":false}' }); refresh(); });
  refresh();
  setInterval(refresh, 4000);
})();

/* ---------- 第 14 周：离线与补传页 ---------- */
(function initOutbox() {
  const list = document.getElementById('outboxList');
  const counts = document.getElementById('outboxCounts');
  const tag = document.getElementById('linkTag');
  if (!list) return;
  const ST_CN = { pending: '待发送（本地已存，远端未收）', received: '已接收', failed: '失败' };

  async function refresh() {
    try {
      const d = await (await fetch('/api/outbox')).json();
      if (tag) tag.textContent = d.online ? '在线' : '⚠ 离线（本地记录中）';
      if (counts) counts.innerHTML = '<span class="tag">待发送 ' + d.counts.pending + '</span><span class="tag">已接收 ' + d.counts.received +
        '</span><span class="tag">失败 ' + d.counts.failed + '</span>' + (d.overflow_count ? '<span class="tag">队列满拒绝 ' + d.overflow_count + '</span>' : '');
      list.innerHTML = (d.items || []).map((it) =>
        '<div class="snap-item">' + it.id + ' · ' + (ST_CN[it.state] || it.state) +
        ' · 观测 ' + new Date(it.observed_at).toISOString() +
        (it.sent_at ? ' · 补传 ' + new Date(it.sent_at).toISOString() : '') +
        (it.error ? ' · ' + it.error : '') +
        (it.state === 'failed' ? ' <button data-retry="' + it.id + '">重试</button>' : '') + '</div>'
      ).join('') || '<div class="empty">队列为空。</div>';
      for (const b of list.querySelectorAll('button[data-retry]')) {
        b.addEventListener('click', async () => {
          await fetch('/api/outbox/retry', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: b.dataset.retry }) });
          refresh();
        });
      }
    } catch (_) {}
  }
  async function link(online) {
    await fetch('/api/link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ online }) });
    refresh();
  }
  const off = document.getElementById('btnLinkOff');
  const on = document.getElementById('btnLinkOn');
  const add = document.getElementById('btnOutboxAdd');
  const clr = document.getElementById('btnOutboxClear');
  if (off) off.addEventListener('click', () => link(false));
  if (on) on.addEventListener('click', () => link(true));
  if (add) add.addEventListener('click', async () => {
    await fetch('/api/outbox', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ observed_at: Date.now(), fields: { note: '手动本地保存（页面操作）' } }) });
    refresh();
  });
  if (clr) clr.addEventListener('click', async () => {
    await fetch('/api/outbox/clear', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    refresh();
  });
  refresh();
  setInterval(refresh, 2500);
})();

/* ---------- 第 16 周：测试与指标页 ---------- */
(function initMetrics() {
  const out = document.getElementById('metricsOut');
  if (!out) return;
  const NLJ = String.fromCharCode(10);

  async function refresh() {
    try {
      const d = await (await fetch('/api/metrics')).json();
      const L = [];
      L.push('生成时间：' + new Date(d.generated_at).toISOString());
      L.push('');
      L.push('【任务】请求 ' + d.task.total_requests + ' 条，终态 ' + d.task.terminal +
        '（完成 ' + d.task.completed + ' / 超时 ' + d.task.timeout + ' / 过期 ' + d.task.expired +
        ' / 取消 ' + d.task.cancelled + ' / 失败 ' + d.task.failed + '）');
      L.push('任务完成率：' + (d.task.completion_rate_pct == null ? '—（无终态样本）' : d.task.completion_rate_pct + '%') +
        '   口径：' + d.task.completion_denominator);
      L.push('受理（created→dispatched）p50/p90：' + fmtMs(d.task.accepted_ms) + '   口径：' + d.task.accepted_definition);
      L.push('设备反馈（created→acked/completed）p50/p90：' + fmtMs(d.task.device_feedback_ms) + '   口径：' + d.task.device_feedback_definition);
      L.push('端到端完成 p50/p90：' + fmtMs(d.task.end_to_end_ms) + '   口径：' + d.task.end_to_end_definition);
      L.push('');
      L.push('【提醒】创建 ' + d.prompts.prompts_created + ' 次，抑制 ' + d.prompts.prompts_suppressed + ' 次，抑制比 ' +
        (d.prompts.suppression_ratio_pct == null ? '—' : d.prompts.suppression_ratio_pct + '%') +
        '；已回应 ' + d.prompts.responded + '，忽略 ' + d.prompts.ignored);
      L.push('【恢复】' + (d.recovery.available ? ('最近一轮 ' + d.recovery.recovery_success_pct + '%（' + d.recovery.cases.length + ' 个恢复类用例）') : d.recovery.note));
      if (d.outbox) L.push('【发件箱】待发送 ' + d.outbox.pending + ' / 已接收 ' + d.outbox.received + ' / 失败 ' + d.outbox.failed + ' / 队列满拒绝 ' + d.outbox.overflow);
      L.push('');
      L.push('说明：' + d.notes.join(' '));
      out.textContent = L.join(NLJ);
    } catch (err) { out.textContent = '加载失败：' + err; }
  }
  function fmtMs(m) {
    if (!m || !m.n) return '—（无样本）';
    return m.p50 + 'ms / ' + m.p90 + 'ms（n=' + m.n + '）';
  }

  const btn = document.getElementById('btnCompare');
  const cmpOut = document.getElementById('cmpOut');
  if (btn) btn.addEventListener('click', async () => {
    const r1 = document.getElementById('cmpR1').value || 1;
    const r2 = document.getElementById('cmpR2').value || 2;
    try {
      const d = await (await fetch('/api/tests/compare?r1=' + r1 + '&r2=' + r2)).json();
      if (!d.ok) { cmpOut.textContent = '对照不可用：' + (d.error || ''); return; }
      const L = ['第 ' + r1 + ' 轮 ' + d.round1.run_id + '（' + d.round1.summary.passed + '/' + d.round1.summary.total + '） vs 第 ' + r2 + ' 轮 ' + d.round2.run_id + '（' + d.round2.summary.passed + '/' + d.round2.summary.total + '）', ''];
      for (const r of d.rows) {
        L.push(r.case + '：第1轮=' + (r.round1 ? (r.round1.pass ? '✓' : (r.round1.skip ? '○' : '✗')) : '无') +
          '  第2轮=' + (r.round2 ? (r.round2.pass ? '✓' : (r.round2.skip ? '○' : '✗')) : '无') + '  → ' + r.changed);
      }
      L.push(''); L.push(d.note);
      cmpOut.textContent = L.join(NLJ);
    } catch (err) { cmpOut.textContent = '请求失败：' + err; }
  });

  const utBtn = document.getElementById('btnUserTest');
  const utOut = document.getElementById('utOut');
  async function refreshUserTests() {
    if (!utOut) return;
    try {
      const d = await (await fetch('/api/user-tests')).json();
      const L = ['记录 ' + d.count + ' 条；' + d.summary.sample_note];
      if (d.count) L.push('成功 ' + d.summary.success + ' / 部分 ' + d.summary.partial + ' / 失败 ' + d.summary.failure + '，成功率 ' + d.summary.success_rate_pct + '%');
      for (const r of (d.records || []).slice(0, 10)) {
        L.push('· ' + r.participant_code + '（' + r.cohort + '）' + r.task + ' → ' + r.result +
          (r.duration_ms != null ? ' · ' + r.duration_ms + 'ms' : '') + (r.note ? ' · ' + r.note : ''));
      }
      utOut.textContent = L.join(NLJ);
    } catch (_) {}
  }
  if (utBtn) utBtn.addEventListener('click', async () => {
    const body = {
      participant_code: (document.getElementById('utCode').value || '').trim(),
      cohort: document.getElementById('utCohort').value,
      task: (document.getElementById('utTask').value || '').trim(),
      result: document.getElementById('utResult').value,
      duration_ms: Number(document.getElementById('utMs').value) || null,
      help_count: Number(document.getElementById('utHelp').value) || 0,
      understood: document.getElementById('utUnderstood').checked,
      recovered: document.getElementById('utRecovered').checked,
      note: (document.getElementById('utNote').value || '').trim(),
      version: 'course-w16',
    };
    try {
      const d = await (await fetch('/api/user-tests', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
      if (!d.ok) { utOut.textContent = '登记失败：' + (d.error || ''); return; }
      refreshUserTests();
    } catch (err) { utOut.textContent = '请求失败：' + err; }
  });

  refresh();
  refreshUserTests();
  setInterval(refresh, 5000);
})();

/* ---------- 第 18 周：现场验收清单 ---------- */
(function initAcceptance() {
  const btn = document.getElementById('btnAcceptance');
  const out = document.getElementById('acceptanceOut');
  if (!btn || !out) return;
  const NLJ = String.fromCharCode(10);
  btn.addEventListener('click', async () => {
    out.textContent = '生成中…';
    try {
      const d = await (await fetch('/api/acceptance')).json();
      const L = [];
      L.push('版本 ' + d.version + ' · 生成于 ' + new Date(d.at).toISOString());
      L.push('运行：Node ' + d.build.node + ' · 已运行 ' + d.build.uptime_s + 's · 期望设备 ' + (d.build.expected_device_id || '未设'));
      L.push('设备：' + (d.runtime.connected ? (d.runtime.device_id + '（' + d.runtime.transport + '）') : '未连接真实开发板') +
        ' · 下行 ' + (d.runtime.downlink || '不可用') + (d.runtime.report_paused ? ' · 周期上报已暂停' : ''));
      L.push('');
      L.push('测试：已记录 ' + d.tests.recorded_runs + ' 轮' + (d.tests.latest ? ('，最近第 ' + d.tests.latest.round + ' 轮 ' + d.tests.latest.summary.passed + '/' + d.tests.latest.summary.total) : ''));
      L.push('任务完成率：' + (d.metrics.task.completion_rate_pct == null ? '—' : d.metrics.task.completion_rate_pct + '%') +
        ' · 设备反馈 p50 ' + (d.metrics.task.device_feedback_ms.p50 == null ? '—' : d.metrics.task.device_feedback_ms.p50 + 'ms'));
      L.push('恢复成功率：' + (d.metrics.recovery.available ? d.metrics.recovery.recovery_success_pct + '%（counted=' + d.metrics.recovery.counted + ', skipped=' + d.metrics.recovery.skipped + '）' : d.metrics.recovery.note));
      L.push('');
      L.push('已验证能力：' + d.capabilities.verified.join('、'));
      L.push('待补验能力：');
      for (const c of d.capabilities.pending) L.push('  · ' + c.name + '：' + c.note);
      L.push('');
      L.push('迁移件：' + d.migration.module + '（' + d.migration.scenario_proof + '，自检 ' + d.migration.self_test_cases + ' 项）');
      L.push('');
      L.push('未完成项：');
      for (const it of d.pending_items) L.push('  · ' + it);
      L.push('');
      L.push(d.disclaimer);
      out.textContent = L.join(NLJ);
    } catch (err) { out.textContent = '生成失败：' + err; }
  });
})();
