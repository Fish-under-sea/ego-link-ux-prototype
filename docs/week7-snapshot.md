# 第 7 周任务说明：按需获取一张环境图像

> 课程：《AI 交互原型与用户体验设计》· 单元 3「视觉感知与事件反馈」
> 周任务卡：第 7 周 · 理论 2＋实践 2 学时
> 本周问题：用户请求查看环境时，系统如何说明采集是否成功，采到的是哪一时刻的画面？

## 1. 按需触发，不持续拍摄

- `POST /api/snapshot` 创建快照请求（`snap-<ts>-<NNNN>`），下发 `snap_once {request_id}`；
  **只在请求或教学事件触发后取图**，摄像头直播（第 3 周扩展）与按需快照是两条独立路径。
- 板端回传 `{"type":"frame","shot":1,"request_id":…,"ts":…,"jpeg":…}` → 请求关联的实证；
  无 `request_id` 的 shot 帧仍走原手动抓拍，**不冒充按需快照**（自检 S7）。

## 2. 四态与证据

| 状态 | 含义 | 证据 |
| --- | --- | --- |
| `capturing` | 采集中 | 命令已下发/入队，等待板端 |
| `completed` | 采集成功 | 带本次 request_id 的帧 + 板端采集时间 `board_ts` + 服务端接收时间 `recv_ts` + 尺寸/字节 |
| `failed` | 采集失败 | 板端 `cam_error` 事件，原因如实透传（如 `camera_busy`） |
| `timeout` | 超时 | `snapshotTimeoutMs`（默认 8s）内无帧；**上次成功图像绝不标为本次成功**；超时≠硬件故障 |

迟到帧（终态后到达）：`late_frame=true` 留痕，不改写终态（与第 6 周迟到观测同一语义）。

画面可用性预检：`usability {method:"heuristic", usable, reason}` —— 仅依据字节量的启发式
（极小 JPEG 疑似纯色/极暗/遮挡），**明确标注非模型判断**；真实遮挡识别模型第 8 周接入。

## 3. 最少保留与回放

- 数量上限 `snapshotKeep`（默认 5）：超出的旧快照整条移除（图像字节+列表），任务日志留 `snapshot_evicted`。
- 时间上限 `snapshotRetentionMinutes`（默认 60）：过期只清图像字节，元数据留痕。
- 回放：`POST /api/snapshot/replay {jpeg_b64, captured_at, note}` → `source:"replay"`，
  保留原采集时间，页面明确标注「非本次实时采集」。

## 4. 新增接口

| 接口 | 作用 |
| --- | --- |
| `POST /api/snapshot` | 创建按需快照请求 |
| `GET /api/snapshot` | 快照列表（含保留策略参数） |
| `GET /api/snapshot/{id}` | 单请求状态与元数据 |
| `GET /api/snapshot/{id}.jpg` | 图像字节（已清除则 404） |
| `POST /api/snapshot/replay` | 回放图像上传（强制 replay 标注） |

WS 推送 `type:"snapshot"`；任务日志事件：`snapshot_created/completed/failed/timeout/late_frame/replay/evicted`。

## 5. 自检记录（真实运行）

```text
命令：node test/snapshot-test.js
结果：11 通过, 0 失败（S1a-c S2 S3 S3b S4 S5 S5b S6 S7）
```

测试板端为协议级模拟（1×1 测试 JPEG，非真实场景）；**真板按需取图待实物补验**：
当前固件支持 `cam_shot` 手动抓拍，`snap_once`（带 request_id 的按需触发）需固件小幅更新
（复用 cam_shot 路径、回传 request_id），列入端侧课协同清单。

## 6. 个人项目迁移点

明确个人项目中图像采集的**触发条件**（用户显式请求/教学事件）与**停止条件**
（单张即停、超时即止、保留上限），杜绝持续拍摄。