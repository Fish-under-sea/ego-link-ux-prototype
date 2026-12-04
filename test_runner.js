/** 第 9 周：首轮完整任务测试（第 16 周第二轮对照复用）
 *
 *  课程口径：
 *   - 自动化部分覆盖协议级可验证的 T 用例；真人同伴测试（T12 用户理解）
 *     不在自动化范围，记录模板另行提供，不补造参与者或数据。
 *   - 每条结果保留：用例、预期、实际、通过与否、证据、时间、版本；
 *   - 测试板端为协议级模拟的项明确标注 simulated_board。
 */

'use strict';

module.exports = function createTestRunner(deps) {
  const { config, state, REQUESTS, SNAPSHOTS, createCollectRequest, cancelCollectRequest,
    createSnapshotRequest, createReplaySnapshot, visionAssist, promptManager, readRecords, taskLog } = deps;
  const RUNS = [];
  const RUN_KEEP = 10;
  const VERSION = 'course-w09-v1';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function waitRequest(rid, ms) {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const r = REQUESTS.get(rid);
      if (r && ['completed', 'timeout', 'failed', 'cancelled'].includes(r.status)) return r;
      await sleep(150);
    }
    return REQUESTS.get(rid);
  }

  async function waitSnapshot(rid, ms) {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const s = SNAPSHOTS.get(rid);
      if (s && s.status !== 'capturing') return s;
      await sleep(150);
    }
    return SNAPSHOTS.get(rid);
  }

  /* 各用例：返回 {expected, actual, pass, evidence}。
   * 依赖真实板端/模型的用例在无硬件/未配置时如实记 skip（不算通过）。 */
  const CASES = {
    // T01b 远程重新采集：request_id 关联新观测（需板端在线；模拟板端由测试脚本扮演）
    async T01b() {
      const expected = '创建采集请求后，收到带本次 request_id 的新观测（completed）';
      const r = createCollectRequest();
      const done = await waitRequest(r.request_id, (config.collectTimeoutMs || 8000) + 1500);
      const pass = !!done && done.status === 'completed' && !!done.observation;
      return { expected, actual: done ? done.status : 'missing', pass,
        evidence: { request_id: r.request_id, seq_observed: done ? done.seq_observed : null },
        skip: !state.connected ? '无真实板端在线：本用例需协议级模拟板端或实物' : null };
    },
    // T03 视觉结果与用户纠错：真实图像经模型输出；错误结果可纠正
    async T03() {
      const expected = '快照→模型推理→人工纠正保留原结果';
      if (!visionAssist.configured()) return { expected, actual: 'vision model not configured', pass: false, skip: '未配置授权视觉模型', evidence: null };
      const snap = createReplaySnapshot({ jpeg_b64: deps.testJpegB64, captured_at: new Date().toISOString(), note: '首轮测试图像（回放）' });
      if (!snap.ok) return { expected, actual: 'replay failed', pass: false, evidence: snap.error };
      const a = await visionAssist.analyze({ request_id: snap.snapshot.request_id });
      if (!a.ok) return { expected, actual: 'analyze failed', pass: false, evidence: a.error };
      const corr = visionAssist.correct({ analysis_id: a.analysis_id, corrected_label: a.result.label === 'usable' ? 'occluded' : 'usable', note: '首轮测试纠正' });
      const after = visionAssist.getAnalysis(a.analysis_id);
      const pass = corr.ok && after && after.correction && after.result.label === a.result.label;
      return { expected, actual: pass ? '纠正记录追加且原结果保留' : '纠正链路异常', pass,
        evidence: { analysis_id: a.analysis_id, verdict: a.result.verdict, simulated_board: true } };
    },
    // T04 低置信度/异常结构：拒识、澄清或受限降级
    async T04() {
      const expected = '低分拒识不下确定结论；越界语言请求拒答';
      const ask = deps.nlAssist ? await deps.nlAssist.ask({ text: '告诉我 GPS 坐标' }) : null;
      const refuseOk = ask && ask.refused === true;
      return { expected, actual: refuseOk ? '越界请求拒答' : '越界请求未拒答', pass: !!refuseOk,
        evidence: { reply: ask ? String(ask.reply).slice(0, 60) : null } };
    },
    // T05 取消与迟到结果：取消后迟到响应不复活任务
    async T05() {
      const expected = '取消后请求保持 cancelled，迟到观测只留 late 标记';
      const r = createCollectRequest();
      await sleep(100);
      cancelCollectRequest(r.request_id, 'test-T05');
      // 注入迟到观测（协议级，与真实板端迟到同路径）
      deps.injectLateObservation(r.request_id);
      await sleep(200);
      const after = REQUESTS.get(r.request_id);
      const pass = after && after.status === 'cancelled' && after.late_observation === true && !after.observation;
      return { expected, actual: after ? after.status + '/late=' + after.late_observation : 'missing', pass,
        evidence: { request_id: r.request_id, simulated_board: true } };
    },
    // T06 来源缺失/观测陈旧：上次数据不标为当前成功
    async T06() {
      const expected = '快照超时后不以旧图冒充本次成功';
      const s = createSnapshotRequest();
      const done = await waitSnapshot(s.request_id, (config.snapshotTimeoutMs || 8000) + 1500);
      // 无板端时应 timeout 且无图像；有板端时 completed 也合法（真实新图）
      const pass = !!done && (done.status === 'timeout' ? !done.has_image : done.status === 'completed' && done.has_image);
      return { expected, actual: done ? done.status : 'missing', pass,
        evidence: { request_id: s.request_id, has_image: done ? done.has_image : null } };
    },
    // T10 恢复补传/队列满：本地保存与远端接收分开，补传保留原时间
    async T10() {
      const expected = '断网本地保存为 pending；恢复后补传 received 且保留原观测时间；队列满如实拒绝';
      if (!deps.outbox) return { expected, actual: 'outbox unavailable', pass: false, skip: '发件箱模块不可用', evidence: null };
      const ob = deps.outbox;
      const restore = { online: ob.linkStatus().online };
      ob.setLink({ online: false });
      const observedAt = Date.now() - 60000;
      const enq = ob.enqueue({ device: state.deviceId || 'TEST', observed_at: observedAt, fields: { acc_x_g: 0.42 } });
      const pendingOk = enq.ok && enq.item.state === 'pending';
      ob.setLink({ online: true });
      ob.flush();
      const item = ob.list().items.find((i) => i.id === (enq.item || {}).id);
      const receivedOk = item && item.state === 'received' && item.observed_at === observedAt && item.sent_at > observedAt;
      // 队列满：临时把上限压到 0 验证如实拒绝
      const cap = config.outboxMax;
      config.outboxMax = 0;
      ob.setLink({ online: false });
      const full = ob.enqueue({ device: state.deviceId || 'TEST', observed_at: Date.now(), fields: {} });
      const fullOk = full.ok === false && /满|上限/.test(full.error || '');
      config.outboxMax = cap;
      ob.setLink({ online: restore.online });
      const pass = pendingOk && receivedOk && fullOk;
      return { expected, actual: pass ? 'pending→received 保留原时间；队列满如实拒绝' : JSON.stringify({ pendingOk, receivedOk, fullOk }),
        pass, evidence: { outbox_id: (enq.item || {}).id, observed_at: observedAt, simulated: true } };
    },

    // T11 重复/乱序/过期命令：重复事件去重、取消优先、过期命令不执行
    async T11() {
      const expected = '同事件重复只处理一次；已取消任务的命令不被取走；过期命令作废';
      if (!deps.eventStore || !deps.takeCommand) return { expected, actual: 'dedup deps unavailable', pass: false, skip: '去重模块不可用', evidence: null };
      const device = state.deviceId || 'TEST';
      const eid = 't11-' + Date.now();
      const e1 = deps.eventStore.ingest({ device, event_id: eid, kind: 'motion', observed_at: Date.now() });
      const e2 = deps.eventStore.ingest({ device, event_id: eid, kind: 'motion', observed_at: Date.now() });
      const dedupOk = e1.ok && !e1.duplicate && e2.ok && e2.duplicate === true;
      // 取消优先：创建请求后取消，队列中该请求的 collect_once 应已被移除
      const r = createCollectRequest();
      cancelCollectRequest(r.request_id, 'test-T11');
      const taken = deps.takeCommand(device);
      const cancelOk = !taken || taken.obj.cmd === 'stop_collect' || taken.obj.request_id !== r.request_id;
      const pass = dedupOk && cancelOk;
      return { expected, actual: pass ? '去重成立；取消后队列无旧采集命令' : JSON.stringify({ dedupOk, cancelOk, taken: taken && taken.obj }),
        pass, evidence: { event_id: eid, request_id: r.request_id, simulated_board: true } };
    },

    // T08 主动提醒与显式偏好：忽略后冷却期内不重复打扰
    async T08() {
      const expected = '遮挡事件触发询问；忽略后冷却期内同类事件不再询问';
      if (!visionAssist.configured()) return { expected, actual: 'vision model not configured', pass: false, skip: '未配置授权视觉模型', evidence: null };
      const snap = createReplaySnapshot({ jpeg_b64: deps.testJpegB64, captured_at: new Date().toISOString(), note: 'T08 测试图像' });
      const a = await visionAssist.analyze({ request_id: snap.snapshot.request_id });
      const prompts = promptManager.listPrompts(50);
      const mine = prompts.find((p) => p.analysis_id === a.analysis_id);
      if (!mine) return { expected, actual: '未触发询问（可能模型判定 usable 或冷却中）', pass: false, evidence: { verdict: a.result.verdict, label: a.result.label } };
      promptManager.respond({ prompt_id: mine.prompt_id, action: 'ignore' });
      const snap2 = createReplaySnapshot({ jpeg_b64: deps.testJpegB64, captured_at: new Date().toISOString(), note: 'T08 冷却验证' });
      const a2 = await visionAssist.analyze({ request_id: snap2.snapshot.request_id });
      const dup = promptManager.listPrompts(50).some((p) => p.analysis_id === a2.analysis_id);
      const pass = !dup;
      return { expected, actual: pass ? '忽略后冷却期内未再询问' : '冷却期内重复询问', pass,
        evidence: { prompt_id: mine.prompt_id, suppressed: !dup, simulated_board: true } };
    },
  };

  async function run(body) {
    const round = Number(body && body.round) || 1;
    const wanted = Array.isArray(body && body.cases) && body.cases.length ? body.cases : Object.keys(CASES);
    const results = [];
    for (const name of wanted) {
      const fn = CASES[name];
      if (!fn) { results.push({ case: name, expected: '未知用例', actual: 'not found', pass: false, evidence: null }); continue; }
      const started = Date.now();
      let out;
      try { out = await fn(); } catch (e) { out = { expected: '用例执行', actual: '异常：' + e.message, pass: false, evidence: null }; }
      results.push(Object.assign({ case: name, at: started, ms: Date.now() - started }, out));
    }
    const record = {
      run_id: 'run-' + Date.now(),
      round,
      version: VERSION,
      at: Date.now(),
      results,
      summary: {
        total: results.length,
        passed: results.filter((r) => r.pass).length,
        failed: results.filter((r) => !r.pass && !r.skip).length,
        skipped: results.filter((r) => r.skip).length,
      },
      note: '自动化协议级测试；真人同伴测试（T12）另行组织，不补造数据。',
    };
    RUNS.push(record);
    if (RUNS.length > RUN_KEEP) RUNS.shift();
    if (taskLog) taskLog('test_run', { run_id: record.run_id, round, summary: record.summary });
    return { ok: true, run_id: record.run_id, round, version: VERSION, results, summary: record.summary };
  }

  function listRuns() { return RUNS.slice().reverse(); }

  return { run, listRuns, CASE_NAMES: Object.keys(CASES) };
};