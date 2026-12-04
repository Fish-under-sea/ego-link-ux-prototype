/** 第 11 周：根据多源证据组织交互上下文（三层 + 有限规则 + 时间窗）
 *
 *  课程口径：
 *   - 三层：原始观测（observations）→ 派生状态（derived）→ 交互决策（decision）；
 *   - 有限规则 + 有效时间窗关联，不要求设备端同时采样；
 *   - 「已知事实＋待确认信息」：事实必须引用证据来源与更新时间；
 *   - 摄像头遮挡不解释为危险；陈旧坐标不包装成当前位置；
 *   - 模型推断与观测明确区分（basis: observation | model）；
 *   - 规则版本留痕；定位融合算法与情感推断不进入基础任务。
 */

'use strict';

const RULES_VERSION = 'rules-w11-v1';

module.exports = function createContextEngine(deps) {
  const { config, sourceTracker, taskLog } = deps;

  const windowMs = () => config.contextWindowMs || 10000;

  /** 从源跟踪器取观测层快照（原始事实，带来源/时间/有效性） */
  function observationsLayer() {
    const src = sourceTracker.allSources();
    const out = {};
    for (const [name, s] of Object.entries(src)) {
      out[name] = {
        source: name,
        state: s.state,
        observed_at: s.observed_at,
        received_at: s.received_at,
        age_ms: s.age_ms,
        last_value: s.last_value,
        last_observed_at: s.last_observed_at,
        source_kind: s.source_kind,
        error: s.error,
        in_window: s.observed_at != null && s.age_ms != null && s.age_ms <= windowMs(),
      };
    }
    return out;
  }

  /** 派生状态层：有限规则，每条带证据与 basis（observation | model） */
  function derivedLayer(obs) {
    const d = {};

    // 规则 R1：运动状态（IMU 加速度幅值偏离 1g 明显 → 疑似移动；仅观测推断，非精确定位）
    const imu = obs.imu;
    if (imu && imu.last_value && typeof imu.last_value.acc_x_g === 'number') {
      const f = imu.last_value;
      const mag = Math.sqrt((f.acc_x_g || 0) ** 2 + (f.acc_y_g || 0) ** 2 + (f.acc_z_g || 0) ** 2);
      const moving = Math.abs(mag - 1) > 0.25;
      d.moving = {
        value: moving ? 'moving' : 'still',
        basis: 'observation',
        stale: imu.state === 'stale' || !imu.in_window,
        state: imu.state,
        rule: 'R1',
        evidence: { source: 'imu', observed_at: imu.last_observed_at || imu.observed_at, magnitude_g: Math.round(mag * 1000) / 1000, source_kind: imu.source_kind },
        note: imu.state === 'stale' ? 'IMU 数据陈旧：以下为最后观测的推断，不代表当前。' : null,
      };
    } else {
      d.moving = { value: null, basis: 'observation', state: imu ? imu.state : 'not_attempted', rule: 'R1', evidence: null, note: '无 IMU 有效观测，不推断运动状态。' };
    }

    // 规则 R2：位置（GNSS；陈旧/无解如实标注，不冒充当前）
    const gnss = obs.gnss;
    if (gnss && (gnss.last_value || gnss.state === 'no_fix')) {
      d.location = {
        value: gnss.last_value,
        basis: 'observation',
        stale: gnss.state === 'stale' || (gnss.last_observed_at != null && Date.now() - gnss.last_observed_at > windowMs()),
        no_fix: gnss.state === 'no_fix',
        state: gnss.state,
        observed_at: gnss.last_observed_at,
        rule: 'R2',
        evidence: { source: 'gnss', observed_at: gnss.last_observed_at, source_kind: gnss.source_kind },
        note: gnss.state === 'no_fix'
          ? '本次无有效解（no_fix）：保留最后有效位置及其时间，不冒充当前定位，不判定设备故障。'
          : (gnss.state === 'stale' ? '位置数据陈旧：以上为历史位置，不是当前位置。' : null),
      };
    } else {
      d.location = { value: null, basis: 'observation', state: gnss ? gnss.state : 'not_attempted', rule: 'R2', evidence: null, note: '无定位观测，不补造位置。' };
    }

    // 规则 R3：场景（视觉模型判断；basis=model，遮挡≠危险）
    const vis = obs.vision;
    if (vis && vis.last_value && vis.last_value.label) {
      d.scene = {
        value: vis.last_value.label,
        basis: 'model',
        score: vis.last_value.score,
        score_type: 'raw_unclibrated',
        stale: vis.state === 'stale' || !vis.in_window,
        state: vis.state,
        rule: 'R3',
        evidence: { source: 'vision', observed_at: vis.observed_at, source_kind: vis.source_kind },
        note: '模型预测（未经校准分数），不是现实事实；遮挡不构成人身风险判断。',
      };
    } else {
      d.scene = { value: null, basis: 'model', state: vis ? vis.state : 'not_attempted', rule: 'R3', evidence: null, note: '无视觉判断。' };
    }

    // 规则 R4：网络连通
    const net = obs.network;
    d.online = {
      value: net ? (net.state === 'fresh' ? true : (net.state === 'failed' ? false : null)) : null,
      basis: 'observation',
      state: net ? net.state : 'not_attempted',
      rule: 'R4',
      evidence: net && net.observed_at ? { source: 'network', observed_at: net.observed_at } : null,
    };

    return d;
  }

  /** 交互决策层：已知事实＋待确认追问；不做危险/情感推断 */
  function decisionLayer(obs, d) {
    const facts = [];
    const questions = [];
    const gaps = [];

    if (d.moving.value && !d.moving.stale) {
      facts.push('设备当前' + (d.moving.value === 'moving' ? '疑似移动' : '静止') + '（IMU 观测，' + fmtAge(obs.imu.age_ms) + '前）。');
    } else if (d.moving.value && d.moving.stale) {
      gaps.push('运动状态仅有陈旧观测（' + fmtAge(obs.imu.age_ms) + '前），不能代表当前。');
      questions.push('设备现在还' + (d.moving.value === 'moving' ? '在移动' : '静止') + '吗？可以请求一次新采集确认。');
    } else {
      gaps.push('没有 IMU 有效观测。');
    }

    if (d.location.value && !d.location.stale && !d.location.no_fix) {
      facts.push('最近报告的位置来自 ' + fmtAge(Date.now() - (d.location.observed_at || 0)) + '前的 GNSS 观测。');
    } else if (d.location.value) {
      gaps.push('位置信息' + (d.location.no_fix ? '本次无有效解（no_fix）' : '已陈旧') + '：最后有效位置是 ' + fmtAge(Date.now() - (d.location.observed_at || 0)) + '前的历史值，不是当前位置。');
      questions.push('最后有效位置是否仍适用？如需当前位置，请等待新的有效定位。');
    } else {
      gaps.push('没有定位观测（不补造位置）。');
    }

    if (d.scene.value === 'occluded' && !d.scene.stale) {
      facts.push('视觉模型判断镜头疑似遮挡（模型预测，非现实事实）。');
      questions.push('是否重拍一张？');
    }

    if (d.online.value === false) {
      gaps.push('网络采集失败：远端能力可能不可用。');
    }

    let summary;
    if (!facts.length) {
      summary = '当前可靠信息不足：' + gaps.join(' ') + ' 系统不编造事实。';
    } else {
      summary = facts.join(' ') + (gaps.length ? ' 待确认：' + gaps.join(' ') : '');
    }

    return {
      summary,
      facts,
      gaps,
      questions,
      rules_version: RULES_VERSION,
      window_ms: windowMs(),
      note: '有限规则关联（非定位融合/情感推断）；模型推断与观测已区分。',
    };
  }

  function fmtAge(ms) {
    if (ms == null) return '?';
    if (ms < 1000) return ms + 'ms';
    if (ms < 60000) return (ms / 1000).toFixed(1) + 's';
    return (ms / 60000).toFixed(1) + 'min';
  }

  /** 完整上下文（三层对照） */
  function build() {
    const observations = observationsLayer();
    const derived = derivedLayer(observations);
    const decision = decisionLayer(observations, derived);
    return { observations, derived, decision, rules_version: RULES_VERSION, built_at: Date.now() };
  }

  return { build, RULES_VERSION };
};