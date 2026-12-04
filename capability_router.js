/** 第 13 周：能力路由与运行位置清单（设备端 / 近端边缘 / 服务器）
 *
 *  课程口径：
 *   - 每项能力标注运行位置与验证状态；电脑运行只算近端边缘验证，
 *     不据此认定微控制器端侧部署完成；
 *   - 区分联网语言增强与本地基础反馈；断外网后本地能力仍可用；
 *   - 能力不可用如实提示，不重建独立平台；
 *   - 目标端真实推理接入需端侧课运行包，未验证前明确记为待补验。
 */

'use strict';

module.exports = function createCapabilityRouter(deps) {
  const { config, state, taskLog, broadcast } = deps;

  let simulatedOffline = false;      // 课堂可控断网注入（明确标注模拟）
  const inferenceRecords = [];       // 目标端推理接入记录
  const INFER_KEEP = 50;

  /* 能力清单：location = device | edge | server；network = 是否依赖外网；
   * verified = 是否已实物/真实服务验证（未验证不冒充） */
  function capabilities() {
    const llmConfigured = !!(process.env.EYE_LLM_BASE_URL && process.env.EYE_LLM_API_KEY);
    const asrConfigured = !!(process.env.EYE_ASR_BASE_URL && process.env.EYE_ASR_API_KEY);
    const ttsConfigured = !!(process.env.EYE_TTS_BASE_URL && process.env.EYE_TTS_API_KEY);
    const visionConfigured = !!(process.env.EYE_VISION_BASE_URL && process.env.EYE_VISION_API_KEY);
    const netDown = simulatedOffline;
    return [
      { name: 'imu_collect', desc: 'IMU 采集与上报', location: 'device', network: false, offline_capable: true,
        available: !!state.connected, verified: true, note: 'QMA6100P 真板已验收（第 1 周）' },
      { name: 'button_help', desc: '按键求助与 LED/屏幕反馈', location: 'device', network: false, offline_capable: true,
        available: true, verified: true, note: '本地反馈先于上报（第 3 周已验收）' },
      { name: 'query_latest', desc: '查询已保存记录', location: 'server', network: false, offline_capable: true,
        available: true, verified: true, note: '本地服务端，局域网即可' },
      { name: 'request_collect', desc: '远程重新采集', location: 'server', network: false, offline_capable: true,
        available: true, verified: true, note: '命令通道串口/WiFi 局域网' },
      { name: 'rule_nlu', desc: '确定性语言基线', location: 'server', network: false, offline_capable: true,
        available: true, verified: true, note: '本地规则，无外网依赖' },
      { name: 'llm_nlu', desc: 'LLM 语言增强', location: 'server', network: true, offline_capable: false,
        available: llmConfigured && !netDown, verified: false, note: '适配槽已接，真实授权服务待补验' },
      { name: 'asr', desc: '语音识别', location: asrConfigured ? 'server' : 'edge', network: asrConfigured, offline_capable: !asrConfigured,
        available: asrConfigured ? !netDown : true, verified: false, note: '默认浏览器近端 Web Speech；服务端适配槽待授权服务' },
      { name: 'tts', desc: '语音合成', location: ttsConfigured ? 'server' : 'edge', network: ttsConfigured, offline_capable: !ttsConfigured,
        available: ttsConfigured ? !netDown : true, verified: false, note: '默认浏览器近端合成' },
      { name: 'vision_usability', desc: '画面可用性/遮挡推理', location: 'server', network: true, offline_capable: false,
        available: visionConfigured && !netDown, verified: false, note: '真实视觉基线待模型课授权服务' },
      { name: 'device_inference', desc: '目标端本地推理', location: 'device', network: false, offline_capable: true,
        available: false, verified: false, note: '待端侧课目标端运行包；协议级接入记录已支持，实物验收待补' },
    ];
  }

  /** 任务路由：返回该任务应走的能力与位置；联网不可用时降级本地 */
  function route(task) {
    const caps = capabilities();
    const find = (n) => caps.find((c) => c.name === n);
    switch (task) {
      case 'query_latest':
      case 'request_collect': {
        const c = find(task);
        return { ok: true, route: { capability: task, location: c.location, offline_capable: true, available: c.available } };
      }
      case 'nlu': {
        const llm = find('llm_nlu');
        if (llm.available) return { ok: true, route: { capability: 'llm_nlu', location: 'server', offline_capable: false, available: true } };
        return { ok: true, route: { capability: 'rule_nlu', location: 'server', offline_capable: true, available: true, degraded: true, note: '联网语言增强不可用，降级本地确定性基线' } };
      }
      case 'vision': {
        const v = find('vision_usability');
        if (v.available) return { ok: true, route: { capability: 'vision_usability', location: 'server', offline_capable: false, available: true } };
        return { ok: true, route: { capability: 'vision_usability', location: 'server', available: false, degraded: true, note: '视觉模型不可用：仅启发式预检（非模型），可重拍或待服务恢复' } };
      }
      default:
        return { ok: false, error: '未知任务：' + task };
    }
  }

  function setOffline(offline) {
    simulatedOffline = !!offline;
    if (taskLog) taskLog('capability_offline_sim', { offline: simulatedOffline });
    if (broadcast) broadcast({ type: 'capabilities', capabilities: capabilities(), simulatedOffline });
    return { ok: true, simulatedOffline };
  }

  /** 目标端推理接入记录（板端/近端上报；verified 默认 false，实物验收另行登记） */
  function recordInference(body) {
    const location = body.location === 'edge' ? 'edge' : 'device';
    const rec = {
      id: 'infer-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      at: Date.now(),
      device: String(body.device || ''),
      model: String(body.model || ''),
      task: String(body.task || ''),
      label: body.label != null ? String(body.label) : null,
      score: typeof body.score === 'number' ? body.score : null,
      latency_ms: typeof body.latency_ms === 'number' ? body.latency_ms : null,
      observed_at: Number(body.observed_at) || Date.now(),
      location,
      verified: false,   // 协议级记录不等于实物验收；端侧课运行包验证后另行登记
      note: String(body.note || (location === 'edge' ? '近端边缘验证：不认定微控制器端侧部署完成' : '协议级接入记录；真实目标端运行待补验')),
    };
    inferenceRecords.push(rec);
    if (inferenceRecords.length > INFER_KEEP) inferenceRecords.shift();
    if (taskLog) taskLog('device_inference', { id: rec.id, device: rec.device, model: rec.model, location });
    return { ok: true, record: rec };
  }

  function listInference() { return inferenceRecords.slice().reverse(); }

  return { capabilities, route, setOffline, recordInference, listInference, isOffline: () => simulatedOffline };
};