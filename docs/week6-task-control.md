# 第 6 周任务说明：让语音任务可以澄清与停止

> 课程：《AI 交互原型与用户体验设计》· 单元 2「自然语言与语音任务交互」
> 周任务卡：第 6 周 · 理论 1＋实践 3 学时
> 本周问题：系统听错了、用户改变主意或回答迟到时，如何保持交互连续？

## 1. 有限多轮任务上下文

- `/api/ask` 每次返回 `session_id`（`sess-<ts>-<NNNN>`，内存保留最近 20 个）。
- 歧义输入 → `intent=clarify`，会话进入 `clarifying`，用户可：
  - **二选一**：`{session_id, choice: 1|2}`（1=查询旧记录，2=请求新采集）；
  - **重新输入**：`{session_id, text: "…"}`（覆盖原话，同一会话）；
  - **停止**：`POST /api/voice/stop {session_id}` → 会话 `cancelled`，后续选择被拒绝。
- 文字页与语音页都提供「1) 查看 / 2) 采集 / 停止」按钮；语音播报可单独停止（前端 `speechSynthesis.cancel()` / `Audio.pause()`）。

## 2. 任务取消与迟到结果隔离（本周核心）

| 环节 | 行为 |
| --- | --- |
| 执行中取消 | 请求状态置 `cancelled`，清超时定时器；尽力下发 `stop_collect` 命令（板端固件支持待补验，未支持时板端仍会执行） |
| 迟到观测 | **数据照常落盘为历史记录**（原采集时间），但绝不改写已取消/超时请求：`late_observation=true` 留痕，不播报、不复活任务 |
| 迟到回执 | 同样只留痕（`late_ack`），不改变终态 |
| 新旧任务 | 每个任务独立 `request_id`；取消旧任务后新任务照常完成，互不覆盖 |

异步任务入口 `POST /api/voice/task {text}`：立即返回 `request_id + session_id`（区别于同步等待的 `/api/ask`），配合 `/api/voice/stop` 实现「执行中停止」。

## 3. request_id 关联时序日志与响应测量

`GET /api/task-log[?request_id=…|?session_id=…]`（内存最近 400 条，WS 实时推送 `task-log`）：

```text
created → dispatched → acked → completed        （正常链路）
created → dispatched → cancelled → late_observation   （取消 + 迟到隔离）
```

所有时间戳为**同一服务端时钟**，可直接计算：
- 输入结束 → 首次反馈：`dispatched.at - created.at`
- 输入结束 → 任务完成：`completed.at - created.at`（自检实测 359–436 ms，模拟板端）
- 取消 → 反馈停止：`cancelled.at`（前端收到即停止播报）

跨设备（板端墙钟 vs 服务端）不做精确差值，沿用第 1 周 `skew_ms` 口径。

## 4. 自检记录（真实运行）

```text
命令：node test/task-control-test.js
结果：13 通过, 0 失败（K1a K1b K2 K3 K4a-d K5 K6a-c K7）
回归：node test/nl-test.js → 11/11；node test/voice-test.js → 8/8
```

覆盖：澄清→选择/重新输入/停止、执行中取消、迟到观测隔离（不复活）、连续两次任务互不覆盖、
时序日志可测量、停止未知会话如实报错。测试板端为协议级模拟（同真实链路协议），
**真人语音取消/慢响应演示待课堂补验**。

## 5. 诚实边界

- `stop_collect` 板端固件尚未实现：取消目前保证**服务端隔离**（不播报/不执行/不覆盖），
  板端停止执行为待补验项（端侧课协同）。
- 半双工按键式语音为基础路径；唤醒词、回声消除、全双工为课程拓展项，未实现。

## 6. 个人项目迁移点

迁移一条「用户反悔后安全恢复」的处理规则：取消 → 终态锁定 → 迟到结果只留档不执行。
该规则与具体传感源无关，可直接用于个人项目的任何异步任务。