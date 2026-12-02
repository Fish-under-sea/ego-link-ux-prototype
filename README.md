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
| 2 | 4—6 | 自然语言与语音任务交互 | 🔄 **第 4 周已验收**，进行中 |
| 3 | 7—9 | 视觉感知与事件反馈 | ⬜ 未开始 |
| 4 | 10—12 | 多源状态与主动交互 | ⬜ 未开始 |
| 5 | 13—15 | 端云协同与异常恢复 | ⬜ 未开始 |
| 6 | 16—18 | 技术体验测试与原型迭代 | ⬜ 未开始 |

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
| `npm run test` | 运行测试 |
| `npm run firmware:build` | 编译固件 |
| `npm run firmware:flash` | 烧录固件 |
| `npm run firmware:monitor` | 串口监视 |
| `npm run wifi:set` | 配置 Wi-Fi |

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

### 周验收与补充文档

| 周次 | 验收记录 |
| :---: | :--- |
| 第 1 周 | [`docs/week-01-验收记录.md`](docs/week-01-验收记录.md) |
| 第 2 周 | [`docs/week-02-验收记录.md`](docs/week-02-验收记录.md) |
| 第 3 周 | [`docs/week-03-验收记录.md`](docs/week-03-验收记录.md) |
| 第 4 周 | [`docs/week-04-验收记录.md`](docs/week-04-验收记录.md) |

- [`docs/imu-monitor-README.md`](docs/imu-monitor-README.md) — IMU 监测说明
- [`docs/week2-remote-collect.md`](docs/week2-remote-collect.md) — 第 2 周远程采集
- [`docs/week3-button-feedback.md`](docs/week3-button-feedback.md) — 第 3 周按键反馈
- [`docs/经验总结-ESP32-S3-EYE.md`](docs/经验总结-ESP32-S3-EYE.md) — 开发板踩坑经验
- [`ASSIGNMENT.md`](ASSIGNMENT.md) · [`INTEGRATION.md`](INTEGRATION.md) — 作业要求与集成说明

---

## 📝 提交与安全约定

- **每周独立提交**：遵循 `完成本周任务 → 当堂验证通过 → 提交本周 → 进入下一周`，提交信息格式为 `feat(w0N): 中文简述`。
- **隐私与安全**：密钥、服务器口令、真实行踪绝不进入源码、截图或报告；摄像头仅按请求/事件触发，不持续拍摄。
- **诚实记录**：未核验的能力不写成「已通过」，模拟与回放结果须明确标注。

---

<sub>课程页：https://ai.openkub.com/courses/ai-interaction-ux/ · 许可证：<a href="LICENSE">MIT</a></sub>
