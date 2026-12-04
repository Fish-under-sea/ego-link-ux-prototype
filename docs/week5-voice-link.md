# 第 5 周任务说明：接通按键说话与语音播报

> 课程：《AI 交互原型与用户体验设计》· 单元 2「自然语言与语音任务交互」
> 周任务卡：第 5 周 · 理论 2＋实践 2 学时
> 本周问题：从「说一句话」到「听到回答」，需要经过哪些可观察的环节？

## 1. 链路与可观察环节

```text
按住说话 ──► ① 录音 ──► ② 识别（ASR）──► ③ 任务执行（复用第 4 周受限工具）──► ④ 播报（TTS）
 browser-mic     Web Speech / 服务端适配槽      query_latest / request_collect        Web Speech / 服务端适配槽
```

四个阶段在「语音助手」页逐个点亮（`recording → recognizing → executing → speaking`），
任一阶段失败都停在该阶段并给出可理解反馈，不静默吞掉。

## 2. 运行位置（能力分层，如实标注）

| 环节 | 默认运行位置 | 可选运行位置 | 说明 |
| --- | --- | --- | --- |
| 录音 | **浏览器近端麦克风**（按住说话，松开结束） | 板载麦克风（**待补验**） | 板端音频接口属端侧课主责，未验证前不声称板端录音可用 |
| ASR | 浏览器 Web Speech（近端） | 服务端授权服务适配槽（`EYE_ASR_BASE_URL/KEY/MODEL`，OpenAI 兼容 `/audio/transcriptions`） | 密钥只留服务端环境变量；未配置时 `/api/voice/ask` 如实返回 `asr_unavailable` |
| 任务 | 服务端（`nl_assistant.js` 受限工具，与第 4 周同一套证据口径） | — | 语音不新增任何越界能力 |
| TTS | 浏览器 `speechSynthesis`（近端） | 服务端授权服务适配槽（`EYE_TTS_*`，`/audio/speech`） | 页面显示「播报位置」 |

页面顶部能力清单来自 `GET /api/voice/capabilities`，识别/合成各自运行在哪一端一目了然。

## 3. 新增接口

| 接口 | 作用 |
| --- | --- |
| `GET /api/voice/capabilities` | 识别/合成的运行位置与限制（音频上限、超时） |
| `POST /api/voice/ask` | base64 音频 → 服务端 ASR → 第 4 周任务 → 回复 + TTS 信息；测试音频须标注 `source:"test-mock"`（响应带 `simulated_audio:true`） |
| `POST /api/voice/transcript` | 浏览器近端识别出的文本回传，同样走受限任务并留痕 |
| `POST /api/voice/tts` | 文本 → 服务端合成（未配置时如实返回不可用） |
| `GET /api/voice/tts/{id}.wav` | 取回合成音频（内存缓存最近 10 条） |
| `GET /api/voice/sessions` | 语音会话留痕：`voice_id`、来源、各阶段时间戳（第 6 周时序测量复用） |

阶段状态：`done | no_speech | asr_failed | asr_timeout | asr_unavailable`。

## 4. 异常反馈（当堂验证项）

| 情境 | 表现 | 自检用例 |
| --- | --- | --- |
| 无声 / 空录音 | `no_speech`，提示重说或改文字，不执行任务 | V3 |
| 识别服务失败 | `asr_failed`，明确失败；**文字入口不受影响** | V4 |
| 识别服务超时 | `asr_timeout`（`voiceAsrTimeoutMs`，默认 8s），不判设备故障 | V5 |
| 未配置授权识别服务 | `asr_unavailable`，引导浏览器近端或文字输入 | V6 |
| 未配置 TTS | 如实返回不可用，页面用浏览器合成并标注 | V7a |

## 5. 自检记录（真实运行）

```text
命令：node test/voice-test.js
结果：8 通过, 0 失败（V1 V2 V3 V4 V5 V6 V7a V8）
基线：node test/nl-test.js → 11 通过, 0 失败（第 4 周功能零退化）
```

测试用可控 mock ASR/TTS 服务验证适配与状态流转，音频均标注 `simulated_audio:true`；
**真实语音验收（真人对浏览器麦克风说话→听到播报）待课堂/共享音频站补验**，不以模拟结果冒充。

## 6. 诚实边界与待补验清单

- 板载麦克风录音上传：待端侧课音频接口验证后接入（协议预留 `source:"board-mic"`）。
- Web Speech 识别依赖浏览器支持（Chrome/Edge 可用）；不支持时按钮禁用并引导文字输入。
- 服务端 ASR/TTS 为适配槽，需课程授权服务凭据后实测；本记录中的服务端调用均为 mock。

## 7. 个人项目迁移点

为个人项目选定一种真正有操作价值的语音任务：建议「语音查询最近一次传感记录」——
只读、低风险、复用受限工具与证据回复，迁移成本低。