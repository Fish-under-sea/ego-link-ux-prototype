# 第 14 周任务说明：断网时明确告知，恢复后正确补传

> 课程：《AI 交互原型与用户体验设计》· 单元 5「端云协同与异常恢复」
> 周任务卡：第 14 周 · 理论 1＋实践 3 学时
> 本周问题：没有网络时，用户怎样知道操作已在本地记录、远端还未收到？

## 1. 四态与双重状态表达

| 状态 | 含义 | 页面表达 |
| --- | --- | --- |
| 在线 | 链路正常 | 「在线」 |
| `pending` | **本地已保存、远端待接收** | 「待发送（本地已存，远端未收）」——绝不显示为远端已收 |
| `received` | 远端已接收 | 显示观测时间 + 补传时间两个时刻 |
| `failed` | 发送失败 | 带原因与重试计数，可手动重试 |

`GET /api/link`：链路状态 + 三态计数 + 队列满拒绝计数（`overflow_count`）。

## 2. 恢复补传语义

- 恢复联网后自动补传 pending/failed（受控重试：自动最多 3 次，间隔 `outboxRetryMs`）；
- 补传落盘 `records.ndjson` 带 **`backfill:true` + 原 `board_ts`**，`transport:"outbox-backfill"`；
- **补传是历史记录**：不刷新 IMU 当前实时状态（第 10 周联动，自检 O3c）；
- 原始观测保留策略（补传历史）与控制命令有效期（第 15 周过期作废）**明确区分**。

## 3. 队列满与失败

- `outboxMax`（默认 200，测试 5）：超出如实返回 507 + 「队列已满…不静默丢弃」，`overflow_count` 留痕；
- 失败注入 `POST /api/link {failNext:N}`（课堂可控，标注模拟）；
- 手动重试 `POST /api/outbox/retry {id}`（已送达则如实拒绝，幂等）；
- 清空 `POST /api/outbox/clear`：默认保留 pending；`{all:true}` 显式丢弃全部并留痕。

## 4. 接口

| 接口 | 作用 |
| --- | --- |
| `GET/POST /api/link` | 链路状态查询 / 断网注入（标注模拟） |
| `POST /api/outbox` | 本地保存观测（离线 pending，在线即发） |
| `GET /api/outbox` | 队列明细与计数 |
| `POST /api/outbox/retry` | 受控重试 |
| `POST /api/outbox/clear` | 显式清空 |

WS 推送 `type:"outbox"`；任务日志 `link_change / outbox_enqueued / outbox_received / outbox_failed / outbox_overflow / outbox_cleared`。

## 5. 自检记录（真实运行）

```text
命令：node test/offline-test.js
结果：10 通过, 0 失败（O1 O2 O2b O3 O3b O3c O4 O5a O5b O6）
```

## 6. 诚实边界

- 链路断网为**课堂可控注入**（`simulated:true`）；真实板端缓存/网络切换由端侧课主责，
  实物断网/恢复测试待补验；不宣称 4G 切换通过（本板单 WiFi 链路）。

## 7. 个人项目迁移点

迁移「本地已保存、远端待接收」的**双重状态表达**：任何离线操作先本地落盘并明示远端未收，
恢复后按原时间补传——直接复用 outbox 语义。