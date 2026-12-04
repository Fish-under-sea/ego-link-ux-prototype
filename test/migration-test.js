/** 第 17 周：个人项目迁移模块 自检
 *  场景刻意换成「温度过高 → 是否开启风扇」（与视觉无关），
 *  证明 confirm-cancel 模块可脱离主项目独立使用。
 *  运行：node test/migration-test.js
 */
const path = require('path');
const { createConfirmCancel } = require(path.join(__dirname, '..', 'migration', 'confirm-cancel.js'));

let pass = 0, fail = 0;
const check = (n, ok, extra = '') => {
  console.log(`${ok ? '  PASS' : '  FAIL'}  ${n}${extra ? '  -> ' + extra : ''}`);
  ok ? pass++ : fail++;
};

// 可控时钟：不依赖真实等待，验证冷却与 TTL 边界
function makeClock(start) {
  let t = start || 1000000;
  return { now: () => t, advance: (ms) => { t += ms; } };
}

console.log('第 17 周 个人项目迁移模块 自检（温度→风扇场景）\n');

/* M1 确认后执行动作，且只执行一次（幂等） */
{
  const clock = makeClock();
  let fan = 0;
  const flow = createConfirmCancel({ now: clock.now, cooldownMs: 30000, ttlMs: 60000, onConfirm: () => { fan++; return 'fan-on'; } });
  const p = flow.request({ key: 'fan_prompt', question: '温度偏高，是否开启风扇？', trigger: 'temp_high' });
  check('M1a 发起询问返回 pending 与问题文本', !!p && p.status === 'pending' && /风扇/.test(p.question), p && p.question);
  const r1 = flow.respond(p.prompt_id, 'confirm');
  const r2 = flow.respond(p.prompt_id, 'confirm');
  check('M1b 确认执行一次；重复确认被拒绝且不重复执行',
    r1.ok && r1.prompt.status === 'confirmed' && fan === 1 && r2.ok === false && fan === 1,
    'fan=' + fan + ' second=' + r2.error);
}

/* M2 忽略：不执行动作，且重新进入冷却（不反复打扰） */
{
  const clock = makeClock();
  let fan = 0, ignored = 0;
  const flow = createConfirmCancel({ now: clock.now, cooldownMs: 30000, onConfirm: () => { fan++; }, onIgnore: () => { ignored++; } });
  const p = flow.request({ key: 'fan_prompt', question: '是否开启风扇？' });
  const r = flow.respond(p.prompt_id, 'ignore');
  const again = flow.request({ key: 'fan_prompt', question: '是否开启风扇？' });
  check('M2 忽略后不执行动作且冷却期内不再询问',
    r.ok && r.prompt.status === 'ignored' && fan === 0 && ignored === 1 && again === null,
    'fan=' + fan + ' ignored=' + ignored + ' again=' + again);
}

/* M3 冷却到期后可再问；TTL 过期后回应无效 */
{
  const clock = makeClock();
  const flow = createConfirmCancel({ now: clock.now, cooldownMs: 1000, ttlMs: 5000 });
  const p1 = flow.request({ key: 'k', question: 'q1' });
  clock.advance(1200);
  const p2 = flow.request({ key: 'k', question: 'q2' });
  check('M3a 冷却到期后可再次询问', !!p1 && !!p2 && p1.prompt_id !== p2.prompt_id);
  clock.advance(6000);
  const late = flow.respond(p2.prompt_id, 'confirm');
  check('M3b 超过 TTL 的询问过期，回应被拒绝', late.ok === false && /已处理（expired）/.test(late.error || ''), late.error);
}

/* M4 接偏好存储：关闭后不询问；稍后结束再问 */
{
  const clock = makeClock();
  const prefsState = { enabled: false, snoozeUntil: 0 };
  const stats = { created: 0, suppressed: 0 };
  const prefs = {
    allows: (key) => {
      if (clock.now() < prefsState.snoozeUntil) return { allowed: false, reason: 'snoozed' };
      if (!prefsState.enabled) return { allowed: false, reason: 'disabled' };
      return { allowed: true };
    },
    countCreated: () => { stats.created++; },
    countSuppressed: () => { stats.suppressed++; },
  };
  const flow = createConfirmCancel({ now: clock.now, cooldownMs: 10, prefs });
  const off = flow.request({ key: 'fan_prompt', question: 'q' });
  prefsState.enabled = true;
  prefsState.snoozeUntil = clock.now() + 5000;
  const snoozed = flow.request({ key: 'fan_prompt', question: 'q' });
  clock.advance(6000);
  const on = flow.request({ key: 'fan_prompt', question: 'q' });
  check('M4 偏好关闭/稍后不打扰，恢复后可询问且计数留痕',
    off === null && snoozed === null && !!on && stats.created === 1 && stats.suppressed === 2,
    JSON.stringify({ off: !!off, snoozed: !!snoozed, on: !!on, stats }));
}

/* M5 不同 key 互不影响（迁移到多入口场景） */
{
  const clock = makeClock();
  const flow = createConfirmCancel({ now: clock.now, cooldownMs: 60000 });
  const a = flow.request({ key: 'temp', question: '温度高，开风扇？' });
  const b = flow.request({ key: 'light', question: '光线暗，开补光？' });
  check('M5 不同触发源独立冷却，互不抑制', !!a && !!b && a.prompt_id !== b.prompt_id);
}

/* M6 模块零依赖、可单独拷贝：不引入主项目任何文件 */
{
  const src = require('fs').readFileSync(path.join(__dirname, '..', 'migration', 'confirm-cancel.js'), 'utf8');
  const requires = (src.match(/require\(/g) || []).length;
  check('M6 迁移模块零 require、无主项目耦合', requires === 0, 'requires=' + requires);
}

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
process.exit(fail ? 1 : 0);