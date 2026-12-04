# 第 15 周任务说明：处理重复、迟到与过期任务

> 课程：《AI 交互原型与用户体验设计》· 单元 5「端云协同与异常恢复」
> 周任务卡：第 15 周 · 理论 1＋实践 3 学时（含 1 学时集中排错）
> 本周问题：同一条消息重复到达、旧结果晚到、命令已经过期，系统如何保持可信？

## 1. 三条时间纪律

| 对象 | 规则 | 实现 |
| --- | --- | --- |
| **事件** | `(device, event_id)` 在 `eventDedupWindowMs`（默认 10s）内重复到达 → 只处理一次 | `event_store.js`；重复份丢弃但 `dedup_dropped` 计数留痕，**去重先于任何下游副作用** |
| **控制命令** | 超过 `cmdTtlMs`（默认 15s）未被取走 → 作废，设备上线也不执行 | `cmdQueue` TTL + `dropExpiredCommands()`；对应请求如实 `expired` |
| **观测** | 板端 `seq` 倒退的旧帧不覆盖实时状态，但**仍落盘为历史**（`out_of_order:true`） | `handleLine` 乱序保护 |
| **取消** | 取消优先级最高：队列中同请求的未取走命令直接移除，再尽力下发 `stop_collect` | `cancelCollectRequest()` |

**数据不丢 vs 任务不复活**：迟到观测、乱序帧、补传观测都保留为历史记录；已取消/过期/超时的**控制任务**不因迟到结果复活。

## 2. 过期收尾与提示语义

- 未送达请求即使设备从不轮询，也会在心跳（1s）里按 TTL 收尾为 `expired`，
  提示固定写明「**过期≠硬件故障**」，不以旧值冒充；
- 事件缺 `event_id` 直接 400：去重依赖稳定标识，不猜；
- 重复到达响应 `{duplicate:true, dedup_dropped:N}`，页面/日志可核对。

## 3. 接口

| 接口 | 作用 |
| --- | --- |
| `POST /api/event {device, event_id, kind, observed_at}` | 事件入口（窗口内去重） |
| `GET /api/events[?device=…]` | 已接受事件 + `accepted / dedup_dropped` 计数 |
| `GET /api/task-log?request_id=…` | 任务时序（含 `request_expired` / `late_observation` / `cancelled`） |

WS 推送 `type:"event"` / `"event-dedup"`。

## 4. 异常序列注入回归（自检）

```text
命令：node test/dedup-test.js
结果：9 通过, 0 失败
D1/D1b 过期命令作废 + 请求如实 expired
D2     取消优先：板端只取到 stop_collect
D3     同事件重发 3 次 → 处理 1 次，dropped=2
D4/D5  乱序旧帧不覆盖当前状态，但仍落盘为历史
D7     重复+乱序组合后 seq=64、5 条记录无重复
D8     无应答按有效期收尾，不判硬件故障
```

## 5. 全量回归（本轮实测）

| 测试 | 结果 |
| --- | --- |
| acceptance（第 1 周基线） | 12 / 12 |
| help（第 3 周） | 26 / 26 |
| nl（第 4 周） | 11 / 11 |
| voice / taskctl（第 5—6 周） | 8 / 8 · 13 / 13 |
| snapshot / vision / proactive（第 7—9 周） | 11 / 11 · 8 / 8 · 10 / 10 |
| multisource / context / preference（第 10—12 周） | 9 / 9 · 9 / 9 · 11 / 11 |
| capability / offline / dedup（第 13—15 周） | 10 / 10 · 10 / 10 · 9 / 9 |

## 6. 诚实边界

- 去重窗口为内存实现（服务重启即清空）；跨重启去重需持久化，列为后续深化项；
- 板端 `stop_collect` 仍待固件支持：当前保证服务端隔离 + 队列移除，板端停止执行待补验。

## 7. 个人项目迁移点

为个人项目的异步任务补上「**过期即作废、迟到只留档**」两条规则，
并保留去重计数，便于解释「为什么没有重复提醒」。