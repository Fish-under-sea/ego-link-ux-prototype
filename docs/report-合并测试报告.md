# 合并测试报告（第 18 周成果包）

> 项目：Ego Link · AI 交互原型（ESP32-S3-EYE → 服务端 → Web）
> 版本：`course-w18`（分支 `course/w05-w18`）· 生成日期：2026-12-04
> 范围：第 5—18 周增量；第 1—4 周基线保留并通过回归。

## 1. 环境与复现命令

| 项 | 值 |
| --- | --- |
| 运行环境 | Windows 11 · Node.js v24.18.0 · PowerShell 7 |
| 服务端 | 原生 Node（`node:http` + `ws` + `serialport`），无框架 |
| 前端 | 原生 HTML/JS（服务端托管 `public/`） |
| 启动 | `npm start`（默认 8080） |
| 自检 | `node test/<name>.js`，或 `npm run test:<name>` |
| 数据落盘 | `data/records.ndjson`（一帧观测一条记录；补传/乱序带标记） |

## 2. 测试范围与结果（本轮全量实测）

```text
16 个脚本 / 180 项断言，全部通过
```

| 周 | 脚本 | 覆盖 | 结果 |
| --- | --- | --- | --- |
| 1—3 基线 | `acceptance-test.js` | 采集—存储—查询—页面、停采保留 | 12 / 12 |
| 3 | `help-test.js` | 按键求助、回执、取消、双通道 | 26 / 26 |
| 4 | `nl-test.js` | 受限工具、证据回复、歧义、越界 | 11 / 11 |
| 5 | `voice-test.js` | ASR/TTS 适配槽、四态、无声/失败/超时 | 8 / 8 |
| 6 | `task-control-test.js` | 澄清多轮、取消、迟到隔离、时序 | 13 / 13 |
| 7 | `snapshot-test.js` | 按需快照四态、迟到帧、保留策略、回放标注 | 11 / 11 |
| 8 | `vision-test.js` | 结构化解析、低分拒识、高分误判纠正 | 8 / 8 |
| 9 | `proactive-test.js` | 主动询问、确认/忽略/冷却、首轮测试 | 10 / 10 |
| 10 | `multisource-test.js` | 五态、数据年龄、no_fix、补传 | 9 / 9 |
| 11 | `context-test.js` | 三层上下文、时间窗、遮挡≠危险 | 9 / 9 |
| 12 | `preference-test.js` | 五种反馈、版本回退、去重 | 11 / 11 |
| 13 | `capability-test.js` | 运行位置、断网降级、目标端记录 | 10 / 10 |
| 14 | `offline-test.js` | 发件箱四态、原时间补传、队列满 | 10 / 10 |
| 15 | `dedup-test.js` | 事件去重、命令过期、取消优先、乱序 | 9 / 9 |
| 16 | `ux-test.js` | 指标口径、两轮对照、T12 登记诚实性 | 15 / 15 |
| 17 | `migration-test.js` | 迁移件（温度→风扇）六项语义 | 8 / 8 |

命令与日志均为本机实际运行；模拟依赖（板端/模型/语音服务）在各自脚本中标 `simulated`，
**不冒充实物验收**。

## 3. 体验指标（真实留痕，协议级板端）

同场景：4 次正常远程采集 + 1 次停采后请求。

| 指标 | 值 | 口径 |
| --- | --- | --- |
| 任务完成率 | 80%（4/5） | completed / (completed+timeout+expired+cancelled+failed) |
| 受理 accepted | p50 0ms / p90 0ms（n=4） | created → dispatched，仅表示命令已写出 |
| 设备反馈 | p50 157ms / p90 189ms（n=4） | created → acked/completed |
| 端到端完成 | p50 79ms / p90 146ms（n=4） | created → completed |
| 提醒抑制 | 本轮 0 次提醒 / 0 次抑制 | 未触发遮挡事件，如实为空 |

**注意**：协议级板端（120—150ms 轮询）与真板时延不同；受理 p50 0ms 不是用户等待。
真板数值待实物重测，不作为产品指标。

## 4. 两轮对照（同一 runner）

| 用例 | 第 1 轮 | 第 2 轮 | 变化 |
| --- | --- | --- | --- |
| T05 取消与迟到 | ✓ | ✓ | same |
| T06 来源缺失/陈旧 | ✓ | ✓ | same |
| T10 恢复补传/队列满 | ✗ → 修复后 ✓ | ✓ | 修复后一致 |
| T11 重复/乱序/过期 | ✓ | ✓ | same |

第 1 轮 T10 的失败是真实缺陷：`outboxMax=0` 被 `|| 200` 兜底吞掉，队列满判定失效；
已改为 `typeof === 'number'` 判定。该缺陷由测试发现，非事后补写。

## 5. 证据驱动的两处口径修正（第 17 周）

1. **受理 ≠ 设备反馈**：第 16 周 `首次反馈 p50=0ms` 实为 `dispatched` 与 `created` 同毫秒，
   会把 157ms 的真实等待报成 0；已拆分 `accepted_ms` / `device_feedback_ms`。
2. **跳过 ≠ 失败**：恢复成功率原分母含 `skip`，未配置模型时会把「未验证」算成失败；
   现分母仅含已执行用例，并返回 `counted / skipped`。

## 6. 能力边界与未完成项（如实）

| 项 | 状态 |
| --- | --- |
| 板端 `snap_once`（按需快照） | **待补验**：固件目前只有手动 `cam_shot` |
| 板端 `stop_collect`（执行中取消） | **待补验**：当前靠服务端隔离 + 队列移除 |
| 真实视觉 / LLM / ASR / TTS 服务 | 适配槽已接，**真实授权服务待配置后实测** |
| 目标端（ESP-DL）推理 | 协议级接入记录 `verified=false`，**实物验收待端侧课** |
| 真人同伴任务测试（T12） | **未组织**，指标页不显示成功率 |
| 真实断网/恢复（非注入） | 注入路径已验证，**实物断网待测** |
| 板载麦克风录音 | 未接（默认浏览器近端 Web Speech） |

## 7. 贡献索引（每周一个可独立回滚的提交）

```text
feat(w05) 语音链路          voice_assistant.js · public 语音页 · test/voice-test.js
feat(w06) 澄清与停止        nl_assistant.js 会话 · server 任务日志/取消 · test/task-control-test.js
feat(w07) 按需快照          server SNAPSHOTS · test/snapshot-test.js
feat(w08) 视觉反馈          vision_assistant.js · test/vision-test.js
feat(w09) 主动询问          prompt_manager.js · test_runner.js · test/proactive-test.js
feat(w10) 多源状态          source_tracker.js · test/multisource-test.js
feat(w11) 交互上下文        context_engine.js · test/context-test.js
feat(w12) 用户偏好          preference_store.js · test/preference-test.js
feat(w13) 能力路由          capability_router.js · test/capability-test.js
feat(w14) 离线补传          outbox.js · test/offline-test.js
feat(w15) 去重与过期        event_store.js · test/dedup-test.js
feat(w16) 指标与对照        ux_metrics.js · test/ux-test.js
feat(w17) 口径修正与迁移    migration/confirm-cancel.js · test/migration-test.js
feat(w18) 验收与报告        /api/acceptance · 本报告 · 第 18 周说明
```

每份周说明见 `docs/week5-*.md` … `docs/week18-*.md`；页面截图/运行日志不入库（含本机信息）。

## 8. 已知局限

- 断言均为协议级自动化，不等价于真人可用性结论；
- 内存态（请求表/事件去重/快照/偏好）重启即清空，跨重启语义未实现；
- 前端仅做 Chrome/Edge 手测（Web Speech 依赖浏览器），未做多浏览器矩阵；
- 未做性能压测（单板 10Hz 场景已验证不丢帧，但未测并发多板）。