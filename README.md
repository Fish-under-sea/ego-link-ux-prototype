<div align="center">

# ego-link-ux-prototype

<p>
  <a href="README.md"><b>简体中文</b></a> · <a href="README.en.md">English</a>
</p>

<p>
  <img src="https://img.shields.io/badge/Status-Coursework%20%7C%20%E5%AE%9E%E9%AA%8C%E7%8F%AD%E5%9C%A8%E7%A0%94-8957e5?style=flat-square" alt="Status: Coursework" />
  <img src="https://img.shields.io/badge/Board-ESP32--S3--EYE-e7352c?style=flat-square&logo=espressif&logoColor=white" alt="ESP32-S3-EYE" />
  <img src="https://img.shields.io/badge/Class-25IFIEC-1f6feb?style=flat-square" alt="25IFIEC" />
  <img src="https://img.shields.io/badge/License-MIT-6e7681?style=flat-square" alt="License MIT" />
</p>

<p><b>Ego Link · AI 交互原型（ESP32-S3-EYE → 服务端 → Web 最小交互闭环）</b><br/>
《AI 交互原型与用户体验设计》课程工程 · S2 实验班 · 18 周 × 4 学时，贯穿样例 <b>Ego Link 随身智能终端</b>，按周增量演进。</p>

</div>

> [!NOTE]
> **维护状态：实验班在研项目（25IFIEC · 本学期课程工程）** — 深圳城市职业学院 25 级「智能·创造者创新实验班」本学期进行中项目，按课程进度增量迭代。

---

## 📌 项目定位与系统闭环

将一块 **ESP32-S3-EYE** 开发板、一台服务端与一张 Web 页面连接成一条**真实可跑通的交互链路**：

```text
┌─────────────────────┐        ┌──────────────────┐        ┌─────────────────┐
│   ESP32-S3-EYE      │        │   服务端          │        │   Web 页面      │
│   板端采集与反馈     │ ─────► │  接收·存储·查询   │ ─────► │  操作与状态展示  │
│  （摄像头 + IMU +   │  串口/ │  （学生自建 VPS   │  HTTP  │                 │
│   LCD + 麦克风）    │  网络  │    角色）         │        │                 │
└─────────────────────┘        └──────────────────┘        └─────────────────┘
```

课程按 **6 个单元 / 18 周**推进，每单元聚焦一个主题、每周沉淀一个可当堂验证的增量。

---

## 🎯 六单元进度

| 单元 | 周次 | 主题 | 状态 |
| :---: | :---: | :--- | :--- |
| 1 | 1—3 | 最小交互闭环与设备反馈 | ✅ **第 1—3 周已验收** |
| 2 | 4—6 | 自然语言与语音任务交互 | ✅ **第 4—6 周已完成**（语音链路、澄清/停止） |
| 3 | 7—9 | 视觉感知与事件反馈 | ✅ **第 7—9 周已完成**（按需快照、视觉反馈、主动询问） |
| 4 | 10—12 | 多源状态与主动交互 | ✅ **第 10—12 周已完成**（五态、上下文、偏好回退） |
| 5 | 13—15 | 端云协同与异常恢复 | ✅ **第 13—15 周已完成**（能力路由、离线补传、去重/过期） |
| 6 | 16—18 | 技术体验测试与原型迭代 | ✅ **第 16—18 周已完成**（指标、迁移件、验收清单） |

> 每周增量均有独立提交与自检脚本；**硬件/外部服务依赖项在周说明中逐条标注「待补验」**，未把模拟当实物。

---

## 🧩 后续周期功能（第 5—18 周）

| 周 | 功能 | 页面 | 主要接口 |
| :---: | :--- | :--- | :--- |
| 5 | 按键说话 → 识别 → 任务 → 播报（四态） | 语音助手 | `/api/voice/ask`、`/api/voice/transcript`、`/api/voice/capabilities` |
| 6 | 澄清二选一 / 重新输入 / 停止，迟到结果隔离 | 语音助手、语言助手 | `/api/voice/task`、`/api/voice/stop`、`/api/task-log` |
| 7 | 按需环境快照（四态、保留策略、回放标注） | 环境快照 | `/api/snapshot`、`/api/snapshot/{id}.jpg` |
| 8 | 视觉推理反馈（分数语义、低分拒识、人工纠正） | 环境快照 | `/api/vision/analyze`、`/api/vision/correct` |
| 9 | 视觉事件 → 主动询问（确认/忽略/冷却） | 主动询问 | `/api/prompts`、`/api/test-run` |
| 10 | 多源五态（未尝试/成功/陈旧/no_fix/失败） | 多源状态 | `/api/sources`、`/api/source-event` |
| 11 | 三层上下文（观测→派生→决策）与追问 | 多源状态 | `/api/context` |
| 12 | 显式偏好与版本回退 | 主动询问 | `/api/preferences` |
| 13 | 能力路由与运行位置清单 | 能力与位置 | `/api/capabilities`、`/api/device-inference` |
| 14 | 离线告知与恢复补传（发件箱四态） | 离线与补传 | `/api/link`、`/api/outbox` |
| 15 | 事件去重、命令过期、取消优先 | —（日志/接口） | `/api/event`、`/api/events` |
| 16 | 体验指标与两轮对照、T12 登记 | 测试与指标 | `/api/metrics`、`/api/tests/compare`、`/api/user-tests` |
| 17 | 指标口径修正 + 个人项目迁移件 | — | `migration/confirm-cancel.js` |
| 18 | 现场验收清单与合并报告 | 测试与指标 | `/api/acceptance` |

**运行位置口径**：识别/合成默认在浏览器近端；模型调用（LLM/ASR/TTS/视觉）为服务端适配槽，
密钥只从环境变量读取（`EYE_LLM_*` / `EYE_ASR_*` / `EYE_TTS_*` / `EYE_VISION_*`）；
未配置时如实返回「不可用」，不以模拟输出冒充。

---

## 🧰 硬件规格与技术栈

| 项 | 规格 |
| :--- | :--- |
| 开发板 | **ESP32-S3-EYE** |
| 主控 | ESP32-S3-WROOM-1-**N8R8**（8MB Flash / 8MB PSRAM） |
| 摄像头 | **OV2640** |
| 显示屏 | **ST7789** 240×240 LCD |
| 姿态传感 | **QMA6100P** 六轴 IMU |
| 音频 / 存储 | 板载麦克风 / microSD |
| 串口 | **COM4**（ESP32-S3 原生 USB 串口，VID:PID = `303A:1001`） |

### 分层实现

| 层 | 实现 |
| :--- | :--- |
| 板端 | PlatformIO + Arduino/ESP32-S3 |
| 服务端 | **Python 标准库 `http.server`**（`ThreadingHTTPServer`，零第三方依赖，课堂任意机器即开即跑） |
| 前端 | 原生 HTML / JS（由服务端托管，见 `web/`） |
| 辅助工具 | Node.js — `imu-monitor`（`serialport` + `ws`，串口监视与实时推送） |

### `package.json` 常用脚本（`imu-monitor`）

| 脚本 | 作用 |
| :--- | :--- |
| `npm start` | 启动串口监视服务 |
| `npm run ports` | 列出可用串口 |
| `npm run test` | 第 1 周基线验收 |
| `npm run test:help` / `test:nl` / `test:voice` / `test:taskctl` | 求助 / 语言 / 语音 / 澄清停止 |
| `npm run test:snapshot` / `test:vision` / `test:proactive` | 快照 / 视觉 / 主动询问 |
| `npm run test:multisource` / `test:context` / `test:preference` | 多源 / 上下文 / 偏好 |
| `npm run test:capability` / `test:offline` / `test:dedup` | 能力路由 / 补传 / 去重过期 |
| `npm run test:ux` / `test:migration` | 指标与两轮对照 / 迁移件 |
| `npm run firmware:build` | 编译固件 |
| `npm run firmware:flash` | 烧录固件 |
| `npm run firmware:monitor` | 串口监视 |
| `npm run wifi:set` | 配置 Wi-Fi |

> 全套自检：16 个脚本 / 180 项断言，逐周可单独运行（详见 [`docs/report-合并测试报告.md`](docs/report-合并测试报告.md)）。

---

## 🚀 快速开始

### 1. 板端（PlatformIO）

```bash
cd board
cp src/secrets.example.h src/secrets.h   # 首次：填入 Wi-Fi 与服务器地址
pio run -t upload -t monitor
```

> `secrets.h` 已列入 `.gitignore`，不会进入版本库，凭据仅留在本机。

### 2. 服务端 + Web 页面

```bash
python server/app.py                     # 监听 0.0.0.0:8000，同时托管 web/
```

浏览器访问 `http://<本机IP>:8000/` 查看传感数据与交互状态。

---

## 📁 目录结构与验收记录

| 目录 | 作用 |
| :--- | :--- |
| `board/` | 板端应用（PlatformIO + Arduino/ESP32-S3） |
| `server/` | 接收 + 存储 + 查询服务（学生自建 VPS 角色） |
| `web/` | 操作与状态页面 |
| `docs/` | 周报、验收记录、接口与经验文档 |
| `firmware/`、`public/`、`scripts/`、`test/` | 固件、静态资源、辅助脚本与测试 |
| `migration/` | 零依赖「确认/取消/冷却」模块（个人项目迁移件） |

### 周验收与补充文档

| 周次 | 验收记录 |
| :---: | :--- |
| 第 1 周 | [`docs/week-01-验收记录.md`](docs/week-01-验收记录.md) |
| 第 2 周 | [`docs/week-02-验收记录.md`](docs/week-02-验收记录.md) |
| 第 3 周 | [`docs/week-03-验收记录.md`](docs/week-03-验收记录.md) |
| 第 4 周 | [`docs/week-04-验收记录.md`](docs/week-04-验收记录.md) |
| 第 5—6 周 | [`week5-voice-link.md`](docs/week5-voice-link.md) · [`week6-task-control.md`](docs/week6-task-control.md) |
| 第 7—9 周 | [`week7-snapshot.md`](docs/week7-snapshot.md) · [`week8-vision-feedback.md`](docs/week8-vision-feedback.md) · [`week9-proactive.md`](docs/week9-proactive.md) |
| 第 10—12 周 | [`week10-multisource.md`](docs/week10-multisource.md) · [`week11-context.md`](docs/week11-context.md) · [`week12-preference.md`](docs/week12-preference.md) |
| 第 13—15 周 | [`week13-capability.md`](docs/week13-capability.md) · [`week14-offline.md`](docs/week14-offline.md) · [`week15-dedup-expiry.md`](docs/week15-dedup-expiry.md) |
| 第 16—18 周 | [`week16-ux-metrics.md`](docs/week16-ux-metrics.md) · [`week17-improvement-migration.md`](docs/week17-improvement-migration.md) · [`week18-acceptance.md`](docs/week18-acceptance.md) |
| 合并报告 | [`report-合并测试报告.md`](docs/report-合并测试报告.md)（含贡献索引与待补验清单） |

- [`docs/imu-monitor-README.md`](docs/imu-monitor-README.md) — IMU 监测说明
- [`docs/week2-remote-collect.md`](docs/week2-remote-collect.md) — 第 2 周远程采集
- [`docs/week3-button-feedback.md`](docs/week3-button-feedback.md) — 第 3 周按键反馈
- [`docs/经验总结-ESP32-S3-EYE.md`](docs/经验总结-ESP32-S3-EYE.md) — 开发板踩坑经验
- [`migration/README.md`](migration/README.md) — 个人项目迁移件（确认/取消/冷却，零依赖）
- [`ASSIGNMENT.md`](ASSIGNMENT.md) · [`INTEGRATION.md`](INTEGRATION.md) — 作业要求与集成说明

---

## 📝 提交与安全约定

- **每周独立提交**：遵循 `完成本周任务 → 当堂验证通过 → 提交本周 → 进入下一周`，提交信息格式为 `feat(w0N): 中文简述`。
- **隐私与安全**：密钥、服务器口令、真实行踪绝不进入源码、截图或报告；摄像头仅按请求/事件触发，不持续拍摄。
- **诚实记录**：未核验的能力不写成「已通过」，模拟与回放结果须明确标注。

---

<sub>课程页：https://ai.openkub.com/courses/ai-interaction-ux/ · 许可证：<a href="LICENSE">MIT</a></sub>
