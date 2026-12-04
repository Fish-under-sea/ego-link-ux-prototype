/** 第 16 周：用任务与运行数据检验体验（指标计算 + 两轮对照 + 真人测试记录）
 *
 *  课程口径：
 *   - 指标只从【真实运行留痕】计算：任务时序日志、请求表、提醒/偏好计数、发件箱、测试运行；
 *   - 样本量小就如实标注「同伴测试 / 小样本」，不外推为可用性证明；
 *   - 真人任务测试（T12）只能人工登记，缺字段直接拒绝，**不补造参与者或成功率**；
 *   - 两轮对照只比较已记录的轮次；没有第 2 轮就说没有。
 */

'use strict';

module.exports = function createUxMetrics(deps) {
  const { config, taskLogEntries, REQUESTS, promptManager, preferenceStore, testRunner, outbox } = deps;

  const USER_TESTS = [];
  const USER_KEEP = 50;

  function pct(n, d) { return d > 0 ? Math.round((n / d) * 1000) / 10 : null; }

  function quantile(arr, q) {
    if (!arr.length) return null;
    const a = arr.slice().sort((x, y) => x - y);
    const pos = (a.length - 1) * q;
    const lo = Math.floor(pos), hi = Math.ceil(pos);
    const v = lo === hi ? a[lo] : a[lo] + (a[hi] - a[lo]) * (pos - lo);
    return Math.round(v);
  }

  /** 任务指标：只统计有终态的请求（同一服务端时钟） */
  function taskMetrics() {
    const buckets = { completed: 0, timeout: 0, expired: 0, cancelled: 0, failed: 0, active: 0 };
    for (const r of REQUESTS.values()) {
      if (buckets[r.status] !== undefined) buckets[r.status]++;
      else buckets.active++;
    }
    const terminal = buckets.completed + buckets.timeout + buckets.expired + buckets.cancelled + buckets.failed;

    // 首次反馈：created → dispatched/acked/completed 中最早的后续事件
    // 端到端：created → completed
    const byReq = new Map();
    for (const e of taskLogEntries) {
      if (!e.request_id) continue;
      let arr = byReq.get(e.request_id);
      if (!arr) { arr = []; byReq.set(e.request_id, arr); }
      arr.push(e);
    }
    const accepted = [];       // created → dispatched（服务端受理，通常接近 0ms）
    const deviceFb = [];       // created → acked / completed（设备侧首次回执或结果）
    const endToEnd = [];
    for (const [, evs] of byReq) {
      const created = evs.find((e) => e.event === 'created');
      if (!created) continue;
      const acc = evs.find((e) => e.event === 'dispatched' && e.at >= created.at);
      if (acc) accepted.push(acc.at - created.at);
      // 设备侧反馈：只认设备回执或本次结果；超时/过期/取消是「没等到」，不能算设备反馈
      const dfb = evs.find((e) => ['acked', 'completed'].includes(e.event) && e.at >= created.at);
      if (dfb) deviceFb.push(dfb.at - created.at);
      const done = evs.find((e) => e.event === 'completed' && e.at >= created.at);
      if (done) endToEnd.push(done.at - created.at);
    }

    return {
      total_requests: REQUESTS.size,
      terminal,
      ...buckets,
      completion_rate_pct: pct(buckets.completed, terminal),
      completion_denominator: 'completed / (completed+timeout+expired+cancelled+failed)',
      // 第 17 周修正：把「服务端受理」与「设备侧反馈」分开统计。
      // 证据：第 16 周样本 p50=0ms 实际是 dispatched 与 created 同毫秒，
      // 不能代表用户真正等到设备反馈的时间；混算会低估等待。
      accepted_ms: { n: accepted.length, p50: quantile(accepted, 0.5), p90: quantile(accepted, 0.9) },
      accepted_definition: 'created → dispatched（仅表示命令已写出/入队，不代表设备已执行）',
      device_feedback_ms: { n: deviceFb.length, p50: quantile(deviceFb, 0.5), p90: quantile(deviceFb, 0.9) },
      device_feedback_definition: 'created → acked 或 completed（设备侧首次回执/结果；超时、过期、取消不计入）',
      end_to_end_definition: 'created → completed（仅成功请求）',
      end_to_end_ms: { n: endToEnd.length, p50: quantile(endToEnd, 0.5), p90: quantile(endToEnd, 0.9) },
    };
  }

  /** 提醒打扰指标：重复打扰越少越好（抑制/提醒比） */
  function promptMetrics() {
    let stats = { prompts_created: 0, prompts_suppressed: 0 };
    try { const s = preferenceStore.getStats(); stats = { prompts_created: s.prompts_created, prompts_suppressed: s.prompts_suppressed }; } catch (_) {}
    const all = promptManager ? promptManager.listPrompts(50) : [];
    const responded = all.filter((p) => p.status === 'confirmed' || p.status === 'ignored');
    const ignored = all.filter((p) => p.status === 'ignored').length;
    return {
      prompts_created: stats.prompts_created,
      prompts_suppressed: stats.prompts_suppressed,
      suppression_ratio_pct: pct(stats.prompts_suppressed, stats.prompts_created + stats.prompts_suppressed),
      responded: responded.length,
      ignored,
      ignore_ratio_pct: pct(ignored, responded.length),
      pending: all.filter((p) => p.status === 'pending').length,
    };
  }

  /** 恢复成功率：从最近一次测试运行的异常用例计算（如实按该轮结果） */
  function recoveryMetrics() {
    const runs = testRunner ? testRunner.listRuns() : [];
    if (!runs.length) return { available: false, note: '尚未运行测试（/api/test-run），无恢复数据。' };
    const latest = runs[0];
    const ids = ['T05', 'T06', 'T10', 'T11'];
    const rows = latest.results.filter((r) => ids.includes(r.case));
    if (!rows.length) return { available: false, note: '该轮测试未包含恢复类用例（T05/T06/T10/T11）。', run_id: latest.run_id };
    // 第 17 周修正：跳过的用例不计入分母（未验证≠失败），单独报 skipped
    const skipped = rows.filter((r) => r.skip).length;
    const counted = rows.filter((r) => !r.skip);
    if (!counted.length) {
      return { available: false, run_id: latest.run_id, round: latest.round, skipped,
        note: '恢复类用例全部跳过（依赖未就绪），不计算成功率。' };
    }
    const ok = counted.filter((r) => r.pass).length;
    return {
      available: true, run_id: latest.run_id, round: latest.round,
      cases: rows.map((r) => ({ case: r.case, pass: r.pass, skip: r.skip || null })),
      recovery_success_pct: pct(ok, counted.length),
      counted: counted.length, skipped,
      note: '仅代表本轮自动化用例；跳过的用例不计入分母（未验证≠失败），依赖模拟的用例已在结果中标注。',
    };
  }

  function outboxMetrics() {
    try { const l = outbox.list(); return { pending: l.counts.pending, received: l.counts.received, failed: l.counts.failed, overflow: l.overflow_count }; }
    catch (_) { return null; }
  }

  function snapshot() {
    return {
      ok: true,
      generated_at: Date.now(),
      task: taskMetrics(),
      prompts: promptMetrics(),
      recovery: recoveryMetrics(),
      outbox: outboxMetrics(),
      notes: [
        '指标来自本机真实运行留痕（任务日志/请求表/提醒计数/发件箱/测试运行）。',
        '自动化用例为协议级；真人任务测试需人工登记，未登记即不参与统计。',
        '小样本只用于形成性判断，不代表统计代表性。',
      ],
    };
  }

  /* ---------- 两轮对照 ---------- */
  function compare(round1, round2) {
    const runs = testRunner ? testRunner.listRuns() : [];
    const a = runs.filter((r) => r.round === round1).slice(-1)[0];
    const b = runs.filter((r) => r.round === round2).slice(-1)[0];
    if (!a) return { ok: false, error: '没有第 ' + round1 + ' 轮测试记录。' };
    if (!b) return { ok: false, error: '没有第 ' + round2 + ' 轮测试记录（第二轮需在改进后实际运行）。' };
    const cases = [...new Set([...a.results, ...b.results].map((r) => r.case))].sort();
    const rows = cases.map((c) => {
      const ra = a.results.find((r) => r.case === c);
      const rb = b.results.find((r) => r.case === c);
      return {
        case: c,
        round1: ra ? { pass: ra.pass, ms: ra.ms, actual: ra.actual, skip: ra.skip || null } : null,
        round2: rb ? { pass: rb.pass, ms: rb.ms, actual: rb.actual, skip: rb.skip || null } : null,
        changed: ra && rb ? (ra.pass !== rb.pass ? 'improved_or_regressed' : 'same') : 'only_one_round',
      };
    });
    return {
      ok: true,
      round1: { run_id: a.run_id, at: a.at, version: a.version, summary: a.summary },
      round2: { run_id: b.run_id, at: b.at, version: b.version, summary: b.summary },
      rows,
      note: '对照只比较两轮实际记录；用例缺失或跳过如实标注，不推算差值。',
    };
  }

  /* ---------- 真人任务测试登记（T12）：不补造 ---------- */
  const REQUIRED = ['participant_code', 'cohort', 'task', 'result'];
  function addUserTest(body) {
    const missing = REQUIRED.filter((k) => body[k] === undefined || body[k] === null || String(body[k]).trim() === '');
    if (missing.length) {
      return { ok: false, error: '缺少必填字段：' + missing.join(', ') + '。不补造参与者或结果。' };
    }
    if (!['success', 'failure', 'partial'].includes(String(body.result))) {
      return { ok: false, error: 'result 只能是 success | failure | partial（按实际观察填写）。' };
    }
    if (!['peer', 'target', 'mixed'].includes(String(body.cohort))) {
      return { ok: false, error: 'cohort 只能是 peer（同伴测试）| target（目标用户）| mixed；无目标用户参与时必须填 peer。' };
    }
    const rec = {
      id: 'ut-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      at: Date.now(),
      participant_code: String(body.participant_code).slice(0, 20),   // 匿名编号，禁真实姓名
      cohort: String(body.cohort),
      task: String(body.task).slice(0, 120),
      result: String(body.result),
      duration_ms: typeof body.duration_ms === 'number' ? body.duration_ms : null,
      help_count: typeof body.help_count === 'number' ? body.help_count : null,
      understood: body.understood === true ? true : (body.understood === false ? false : null),
      recovered: body.recovered === true ? true : (body.recovered === false ? false : null),
      note: body.note ? String(body.note).slice(0, 200) : null,
      version: String(body.version || '').slice(0, 40) || null,
    };
    USER_TESTS.push(rec);
    if (USER_TESTS.length > USER_KEEP) USER_TESTS.shift();
    if (taskLogEntries && deps.taskLog) deps.taskLog('user_test_recorded', { id: rec.id, task: rec.task, result: rec.result, cohort: rec.cohort });
    return { ok: true, record: rec };
  }

  function listUserTests() {
    const n = USER_TESTS.length;
    const success = USER_TESTS.filter((r) => r.result === 'success').length;
    return {
      ok: true,
      count: n,
      summary: {
        success, failure: USER_TESTS.filter((r) => r.result === 'failure').length,
        partial: USER_TESTS.filter((r) => r.result === 'partial').length,
        success_rate_pct: pct(success, n),
        cohorts: [...new Set(USER_TESTS.map((r) => r.cohort))],
        sample_note: n ? '小样本（n=' + n + '）用于形成性判断，不代表统计代表性。' : '尚无真人测试记录：不显示成功率，也不推算。',
      },
      records: USER_TESTS.slice().reverse(),
    };
  }

  return { snapshot, compare, addUserTest, listUserTests };
};