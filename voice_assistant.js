/** 第 5 周：语音链路（按键说话 → ASR → 复用第 4 周任务 → TTS 播报）
 *
 *  运行位置口径（课程标准·能力分层）：
 *   - 默认路径：浏览器近端 Web Speech（识别与合成都在浏览器，页面如实标注）；
 *   - 服务端适配槽：仅当配置授权服务（EYE_ASR_* / EYE_TTS_* 环境变量）时启用，
 *     密钥只留服务端，绝不入库、绝不下发板端；
 *   - 本模块不生成、不伪造任何识别文本：识别失败/无声/超时都返回明确阶段，
 *     文字通道（/api/ask）始终可用。
 *
 *  四态流转：recording（浏览器）→ recognizing → executing → speaking（浏览器播放）
 *  服务端负责 recognizing / executing 两段并留痕（voice_id + 阶段时间戳）。
 */

'use strict';

module.exports = function createVoiceAssistant(deps) {
  const { config, nlAssist, broadcast } = deps;

  const SESSION_KEEP = 30;
  const sessions = [];               // 最近 N 条语音会话（时序留痕，第 6 周测量复用）
  let voiceCounter = 0;

  const asrTimeoutMs = () => config.voiceAsrTimeoutMs || 8000;
  const maxAudioBytes = () => (config.voiceMaxAudioKb || 512) * 1024;

  function asrConfigured() {
    return !!(process.env.EYE_ASR_BASE_URL && process.env.EYE_ASR_API_KEY);
  }
  function ttsConfigured() {
    return !!(process.env.EYE_TTS_BASE_URL && process.env.EYE_TTS_API_KEY);
  }

  function newVoiceId() {
    voiceCounter = (voiceCounter % 9999) + 1;
    return `voice-${Date.now()}-${String(voiceCounter).padStart(4, '0')}`;
  }

  function logSession(s) {
    sessions.push(s);
    if (sessions.length > SESSION_KEEP) sessions.shift();
    if (broadcast) broadcast({ type: 'voice', session: publicSession(s) });
  }

  function publicSession(s) {
    return {
      voice_id: s.voice_id,
      source: s.source || null,          // browser-mic | board-mic | test-mock …
      simulated_audio: !!s.simulated_audio,
      stage: s.stage,                    // recognizing|executing|done|no_speech|asr_failed|asr_timeout|asr_unavailable
      transcript: s.transcript || null,
      audio_bytes: s.audio_bytes || 0,
      format: s.format || null,
      created_at: s.created_at,
      recognized_at: s.recognized_at || null,
      task_done_at: s.task_done_at || null,
      task_intent: s.task ? s.task.intent : null,
      reply: s.reply || null,
      error: s.error || null,
    };
  }

  /* ---------- 服务端 ASR 适配（OpenAI 兼容 /audio/transcriptions） ---------- */
  async function transcribe(buf, format) {
    const base = process.env.EYE_ASR_BASE_URL.replace(/\/$/, '');
    const key = process.env.EYE_ASR_API_KEY;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), asrTimeoutMs());
    try {
      const form = new FormData();
      const mime = format === 'wav' ? 'audio/wav' : (format === 'mp3' ? 'audio/mpeg' : 'audio/webm');
      form.append('file', new Blob([buf], { type: mime }), 'audio.' + (format || 'webm'));
      form.append('model', process.env.EYE_ASR_MODEL || 'whisper-1');
      const res = await fetch(base + '/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + key },
        body: form,
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error('asr http ' + res.status);
      const j = await res.json();
      return String(j.text || '').trim();
    } finally {
      clearTimeout(timer);
    }
  }

  /* ---------- 服务端 TTS 适配（OpenAI 兼容 /audio/speech） ---------- */
  const ttsCache = new Map();        // tts_id -> { buf, mime, at }
  const TTS_KEEP = 10;

  async function synthesize(text) {
    const base = process.env.EYE_TTS_BASE_URL.replace(/\/$/, '');
    const key = process.env.EYE_TTS_API_KEY;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), config.voiceTtsTimeoutMs || 8000);
    try {
      const res = await fetch(base + '/audio/speech', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
        signal: ctrl.signal,
        body: JSON.stringify({
          model: process.env.EYE_TTS_MODEL || 'tts-1',
          voice: process.env.EYE_TTS_VOICE || 'alloy',
          input: String(text || '').slice(0, 600),
          response_format: 'wav',
        }),
      });
      if (!res.ok) throw new Error('tts http ' + res.status);
      const buf = Buffer.from(await res.arrayBuffer());
      const id = 'tts-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
      ttsCache.set(id, { buf, mime: 'audio/wav', at: Date.now() });
      while (ttsCache.size > TTS_KEEP) ttsCache.delete(ttsCache.keys().next().value);
      return { available: true, url: '/api/voice/tts/' + id + '.wav', bytes: buf.length, location: 'server' };
    } finally {
      clearTimeout(timer);
    }
  }

  function getTtsAudio(id) { return ttsCache.get(id) || null; }

  /* ---------- 语音入口：音频 → 识别 → 第 4 周任务 → 可播报回复 ---------- */
  async function ask(body) {
    const s = {
      voice_id: newVoiceId(),
      source: (body && body.source) || null,
      // 测试/回放音频必须如实标注；浏览器实时麦克风由前端传 source=browser-mic
      simulated_audio: !!(body && body.simulated) || ((body && body.source) || '') === 'test-mock',
      stage: 'recognizing',
      created_at: Date.now(),
      format: (body && body.format) || 'webm',
    };

    let buf = null;
    try { buf = Buffer.from(String((body && body.audio_b64) || ''), 'base64'); } catch (_) {}
    s.audio_bytes = buf ? buf.length : 0;
    if (!buf || !buf.length) {
      s.stage = 'no_speech';
      s.reply = '没有收到有效音频（无声或空录音）。可以按住按钮重新说一次，或改用文字输入。';
      logSession(s);
      return { ok: true, voice_id: s.voice_id, stage: s.stage, reply: s.reply, simulated_audio: s.simulated_audio, task: null, tts: null };
    }
    if (buf.length > maxAudioBytes()) {
      s.stage = 'asr_failed';
      s.error = 'audio too large';
      s.reply = '录音过长（超过 ' + (config.voiceMaxAudioKb || 512) + ' KB 上限），请缩短后重试。';
      logSession(s);
      return { ok: true, voice_id: s.voice_id, stage: s.stage, reply: s.reply, simulated_audio: s.simulated_audio, task: null, tts: null };
    }

    if (!asrConfigured()) {
      s.stage = 'asr_unavailable';
      s.reply = '服务端未配置授权语音识别服务。请使用页面「按住说话」（浏览器近端识别），或改用文字输入。';
      logSession(s);
      return { ok: true, voice_id: s.voice_id, stage: s.stage, reply: s.reply, simulated_audio: s.simulated_audio, task: null, tts: null };
    }

    let transcript = '';
    try {
      transcript = await transcribe(buf, s.format);
    } catch (e) {
      const aborted = e && (e.name === 'AbortError' || /abort/i.test(String(e.message)));
      s.stage = aborted ? 'asr_timeout' : 'asr_failed';
      s.error = String(e.message || e);
      s.reply = aborted
        ? '语音识别超时（' + asrTimeoutMs() + ' ms 内未返回）。不代表设备故障；可重试或改用文字输入。'
        : '语音识别服务异常，本次没有识别结果。可重试或改用文字输入（文字通道不受影响）。';
      logSession(s);
      return { ok: true, voice_id: s.voice_id, stage: s.stage, reply: s.reply, error: s.error, simulated_audio: s.simulated_audio, task: null, tts: null };
    }

    s.transcript = transcript;
    s.recognized_at = Date.now();
    if (!transcript) {
      s.stage = 'no_speech';
      s.reply = '没有听清有效语句（无声或未能识别）。请靠近麦克风再说一次，或改用文字输入。';
      logSession(s);
      return { ok: true, voice_id: s.voice_id, stage: s.stage, transcript, reply: s.reply, simulated_audio: s.simulated_audio, task: null, tts: null };
    }

    // 复用第 4 周受限工具任务（query/collect/clarify/refuse），证据口径完全一致
    s.stage = 'executing';
    const task = await nlAssist.ask({ text: transcript, device: body && body.device });
    s.task = task;
    s.task_done_at = Date.now();
    s.stage = 'done';
    s.reply = task.reply;
    logSession(s);

    // TTS：配置了授权服务则给出服务端音频；否则前端用浏览器合成（如实标注位置）
    let tts = null;
    if (ttsConfigured()) {
      try { tts = await synthesize(task.reply); }
      catch (e) { tts = { available: false, error: String(e.message || e), location: 'server' }; }
    } else {
      tts = { available: true, location: 'browser', note: '未配置服务端 TTS，由浏览器近端合成播报' };
    }

    return {
      ok: true, voice_id: s.voice_id, stage: s.stage, transcript,
      simulated_audio: s.simulated_audio, task, reply: task.reply, tts,
      timing: {
        received_at: s.created_at, recognized_at: s.recognized_at, task_done_at: s.task_done_at,
        asr_ms: s.recognized_at - s.created_at, task_ms: s.task_done_at - s.recognized_at,
      },
    };
  }

  /* ---------- 浏览器近端识别结果入口（Web Speech 文本回传，同样留痕） ---------- */
  async function askText(body) {
    const s = {
      voice_id: newVoiceId(),
      source: (body && body.source) || 'browser-mic',
      simulated_audio: false,
      stage: 'executing',
      created_at: Date.now(),
      transcript: String((body && body.transcript) || '').trim(),
      recognized_at: Date.now(),
      format: 'browser-speech',
    };
    if (!s.transcript) {
      s.stage = 'no_speech';
      s.reply = '没有听清有效语句。请再说一次，或改用文字输入。';
      logSession(s);
      return { ok: true, voice_id: s.voice_id, stage: s.stage, reply: s.reply, task: null, tts: { available: true, location: 'browser' } };
    }
    const task = await nlAssist.ask({ text: s.transcript, device: body && body.device });
    s.task = task;
    s.task_done_at = Date.now();
    s.stage = 'done';
    s.reply = task.reply;
    logSession(s);
    let tts = { available: true, location: 'browser', note: '由浏览器近端合成播报' };
    if (ttsConfigured()) {
      try { tts = await synthesize(task.reply); } catch (e) { tts = { available: false, error: String(e.message || e), location: 'server' }; }
    }
    return { ok: true, voice_id: s.voice_id, stage: s.stage, transcript: s.transcript, task, reply: task.reply, tts };
  }

  async function ttsEndpoint(body) {
    if (!ttsConfigured()) {
      return { ok: false, available: false, note: '服务端未配置授权 TTS 服务；页面将使用浏览器近端合成。' };
    }
    try {
      const out = await synthesize(body && body.text);
      return Object.assign({ ok: true }, out);
    } catch (e) {
      return { ok: false, available: false, error: String(e.message || e) };
    }
  }

  function capabilities() {
    return {
      asr: { server: asrConfigured(), browser: true, default_location: asrConfigured() ? 'server' : 'browser' },
      tts: { server: ttsConfigured(), browser: true, default_location: ttsConfigured() ? 'server' : 'browser' },
      max_audio_kb: config.voiceMaxAudioKb || 512,
      asr_timeout_ms: asrTimeoutMs(),
    };
  }

  function recentSessions(n = 20) {
    return sessions.slice(-n).reverse().map(publicSession);
  }

  return { ask, askText, ttsEndpoint, getTtsAudio, capabilities, recentSessions };
};