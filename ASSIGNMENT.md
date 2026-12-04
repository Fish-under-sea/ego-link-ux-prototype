# 课程作业提交说明：ESP32 三轴传感器实时上云监控

> 适用场景：把一块开发板上**真实的三轴传感器（IMU）数据**，经网络上报到自己的 VPS/Web 平台，并在网页上展示、可回溯。
> 本说明对应作业要求：前 2 学时确定分工与采集，后 2 学时完成"最小接收+存储服务、查询接口、网页"，并在当堂用**一个已验证传感源**对照"采集值 ↔ VPS 原始记录 ↔ 页面变化"。

---

## 0. 教师要求 → 交付物对照表（提交即用）

| # | 教师要求 | 本项目交付物 / 证据 |
|---|---|---|
| 1 | 用智能体采集**一个真实传感源**并上报自己的 VPS/Web 平台并验证 | 板端 `firmware/s3eye_imu_idf/`（ESP-IDF 工程）：QMA6100P 三轴 IMU 采集 + WiFi HTTP 上报 + USB 串口兜底；服务端 `/api/data` 接收 |
| 2 | 前 2 学时：分析 **板 / VPS / 浏览器** 分工 | 见 §1 三方分工图与表 |
| 3 | 基于**设备型号、实际接线、驱动参考**建立项目、编译、烧录、采集、**验证单位与时间** | §2 依据（ESP32-S3-EYE + QMA6100P @ I²C GPIO4/5，来自官方 BSP）；§3 单位与时间核对 |
| 4 | 后 2 学时：**最小接收 + 存储服务、查询接口、网页** | `server.js`（NDJSON 落盘 + `/api/records` + `/api/devices` + `/api/records.csv`）；`public/*` 网页 |
| 5 | 部署到**分配的 VPS 空间** | §5 部署入口（`HOST`/`PORT` 环境变量、`config.json`） |
| 6 | **修改板端上传逻辑** | 固件 `upload()` 定时 HTTP POST JSON 到 `/api/data`（含 device/mac/ts/iso + IMU 三轴） |
| 7 | 联调**数据/来源/时间**；显示**"无数据"和失败状态**；说明嵌入式调试过程 | 三态显示：实时 / 停采保留(未更新) / 离线清空；`expectedDeviceId` 来源校验；§3 时间核对 |
| 8 | 课前：智能体开发、工具链、Git、VPS 权限检查 | 依赖仅 `serialport` + `ws`（`npm install`）；无构建步骤 |
| 9 | 各组共享设备但用**独立标识与项目空间** | 固件 `DEVICE_ID` + 服务端 `expectedDeviceId`；VPS 记录按 `device_id` 隔离 |
| 10 | 当堂验证：操作一个**已验证传感源(IMU)**，对照**采集值 ↔ VPS 原始记录 ↔ 页面变化** | §3.3 一帧观测=一条记录；网页「VPS 原始记录」面板；`/api/records` |
| 11 | **停采后保留旧时间、提示"未更新"** | `stalePolicy:'keep'` + 前端「未更新」徽章（§2） |
| 12 | 核对数据来自**本组设备**；**页面未写死数值** | 前端「✓ 本组设备 / ⚠ 非本组」徽章；字段由数据驱动动态生成 |
| 13 | 提交：板端/服务端/网页代码 + **部署入口**；**一帧观测→一条记录**；**个人修改与运行说明** | 本目录全部代码；§0.1 个人必改项；§6 运行步骤；§8 提交清单 |
| 14 | 备用路径：**无 VPS 时用自己电脑当服务器** | §5：`HOST=0.0.0.0` 本机/局域网；VPS 故障时本地先跑通 |
| 15 | **USB 仅用于调试，不能冒充独立网络上传** | ✅ **已跑通**：板端 IP `10.1.41.123`，`/api/state` 的 `transport` 为 `wifi`。**证明方法**：`POST /api/disconnect` 释放串口（等价于拔 USB）后，`seq` 仍持续增长（实测 12 秒 +83 帧）。USB 仅用于烧录与串口日志。详见 §6.2 |
| 16 | **第 2 周**：实现 Web **远程采集指令**与**执行结果反馈** | 「远程采集」页 `#collect`：`POST /api/collect` 下发命令 → 板端 `collect_once` 立即采集并回传；状态机 `submitted→dispatched→acked→completed / timeout / failed` |
| 17 | 证明「**新采集**」而非页面重显**旧值** | `request_id` 回环 + 板端 `seq` 严格递增 + 到达时刻晚于下发 + **页面只认 request_id**；界面逐条打勾（§9） |
| 18 | 设计**目标设备、传感源、request_id、完成条件** | 目标设备 `S3EYE-GROUP01`；传感源 QMA6100P 三轴加速度；`request_id` = `req-YYYYMMDD-HHMMSS-NNNN`；完成条件 = 收到带该 id 的观测**且 seq 递增** |
| 19 | 当堂验证：暂停周期上报、**保持命令通道**、改变设备状态后采集 | 「暂停周期上报」按钮 → 命令通道**独立保持**，采集仍返回新观测（§9.3 实测） |
| 20 | 测试**关机 / 重复点击**；超时**不判硬件故障** | 断开设备 → `timeout`（观测区为空，**不拿旧值冒充**）；连点 3 次 → 3 个独立 id 各自采样 |
| 21 | 提交：远程采集功能、请求—回执—新观测记录、**首版状态图** | §9 + [`docs/week2-remote-collect.md`](docs/week2-remote-collect.md)（含 mermaid 状态图与时序图） |
| 22 | **第 3 周**：在前两周工程中增加**按键发起教学求助测试消息** | 板端功能按键（ADC → GPIO1）触发 → 上报 `{"type":"help","event":"request"}`；网页新增「教学求助」页 `#help` |
| 23 | 讲解**本地确认 / VPS 接收 / 查看者回应**的区别，绘制流程并**明确取消** | §10.1 三层反馈表；「取消」= 佩戴者再次按键 或 查看者点「取消求助」 |
| 24 | 复用板端上传与 VPS 任务能力，增加**按键/触摸、屏幕/灯光/蜂鸣** | 按键=板载功能键（ADC）；灯光=**GPIO3 LED**（快闪/慢闪）；屏幕=1.3" ST7789（中文状态字）；**本板无蜂鸣器**，实体反馈由 LED+屏幕实现 |
| 25 | 实现**触发—本地反馈—远端显示—回应/取消** | 板端 `on_button_press()` 先本地反馈再上报 → 服务端 → 网页 → `viewer_ack` 回板端更新屏幕 |
| 26 | 当堂验证：**断开外网后，本地仍能确认按键已触发** | 本地反馈**先于**上报执行，网络失败不影响 LED/屏幕（§10.6 指标①） |
| 27 | 当堂验证：**无远端接收证据时不得显示「对方已收到」** | 服务端只有真收到求助才置 `received`；网页只有命令真写出串口才提示已下发；板端只有收到 `viewer_ack` 才显示并回执 `ack_shown`（§10.6 指标②） |
| 28 | 提交：双向交互工程新增**实体按键与反馈**、任务说明、走查及改进记录、**向个人项目迁移确认/取消机制** | §10 + [`docs/week3-button-feedback.md`](docs/week3-button-feedback.md)（含 §10.8 迁移说明） |
| 29 | **扩展（超出作业要求）**：调用板载摄像头并在 Web 端实时显示 | 「摄像头」页：OV2640 实时画面（MJPEG）+ 可调分辨率/画质/帧率 + 高清单张抓拍（可下载）。**复用既有上行链路**，因此串口与 WiFi 两种传输下都可用。详见 §11 |

---

## 0.1 提交前个人必改项（每人必做，改完即可运行）

**A. 板端固件** —— WiFi 密码**不要**写进 `app_config.h`（该文件会提交到仓库）。
复制模板，把真实值填进本地私密文件：

```bash
cd firmware/s3eye_imu_idf/main
cp app_config.local.h.example app_config.local.h
```

然后编辑 `app_config.local.h`（已被 `.gitignore` 忽略，不会提交）：

```c
#define APP_WIFI_SSID   "你的WiFi名称"      // ← 必须是 2.4GHz，ESP32-S3 不支持 5GHz
#define APP_WIFI_PASS   "你的WiFi密码"      // ← WiFi 密码
#define APP_SERVER_HOST "10.1.41.112"      // ← 运行 server.js 的电脑 IP（局域网内可达）
#define APP_SERVER_PORT 8080               // ← 与服务端端口一致
#define APP_DEVICE_ID   "S3EYE-GROUP01"    // ← 本组独立编号（各组必须不同）
```

> `app_config.h` 会自动 include 这个本地文件并覆盖默认占位符；
> 没有这个文件时用占位符编译（此时只能走 USB 串口）。

**B. 服务端** `config.json`：

```json
"expectedDeviceId": "S3EYE-GROUP01"   // ← 必须与固件 DEVICE_ID 完全相同（本组身份校验）
```

**C. 部署到 VPS**（或本机当服务器）：

```bash
# 本机 / 局域网（推荐先用这个跑通）
HOST=0.0.0.0 PORT=8080 npm start
# 或直接改 config.json 的 host / httpPort
```

> 关键点：`SERVER_HOST`（板端）指向运行 `server.js` 的机器 IP；该机器需与板子在同一局域网，或使用 VPS 公网 IP 并放行端口。**数据经 WiFi 独立网络上传，USB 只用于烧录/调试。**

---

## 1. 板 / VPS / 浏览器 三方分工

```
        ┌─────────────┐   WiFi HTTP    ┌──────────────────┐   WebSocket    ┌──────────────┐
        │  ESP32 开发板 │ ──POST /api/data──▶ │  服务端 (Node.js) │ ──实时推送────▶ │  浏览器网页  │
        │ (采集+上传)  │ ◀── 无需回传 ── │ 接收/落盘/查询   │ ◀──GET /api/*──── │ (展示+回溯)  │
        └─────────────┘                 └──────────────────┘                └──────────────┘
        采集方：QMA6100P IMU              中转+存储：NDJSON 落盘              展示方：三轴面板+
        来源必须真实                      一帧观测=一条记录                  VPS记录查询
```

| 角色 | 职责 | 关键产物 |
|---|---|---|
| **板端（ESP32）** | 读取 IMU、打时间戳、通过 WiFi 上传（并同步经 USB 串口输出 JSON 兜底） | `firmware/s3eye_imu_idf/main/main.c` + `app_config.h` |
| **服务端（VPS/本机）** | 接收上报、落盘为 NDJSON、提供查询接口与 WebSocket 推送 | `server.js`，`data/records.ndjson` |
| **浏览器（网页）** | 实时展示三轴加速度(g / m/s²)、来源设备、板端时间 vs 服务端时间、未更新提示、VPS 记录查询 | `public/index.html` `app.js` |

> 无 VPS 时：用自己电脑当服务器即可（本机 `127.0.0.1` 或局域网 `0.0.0.0`）。USB 仅用于**调试与烧录**，不能用来冒充"独立网络上传已验证"。

---

## 2. 设备型号与接线依据（不靠猜测）

本组设备：**ESP32-S3-EYE（SUB_V1.1）**。接线/驱动依据来自官方资料与板上 BSP 头文件，而非杜撰：

| 项目 | 结论 | 依据 |
|---|---|---|
| 三轴传感器 | **QMA6100P** 加速度计，I²C 地址 `0x12` | 官方 BSP `BSP_CAPS_IMU` 虽为 0（未暴露驱动），但板上确有 QMA6100P；固件先 `i2cScan()` 再按 ID 验证 |
| I²C 引脚 | **SDA = GPIO4，SCL = GPIO5** | `esp-bsp` 中 `BSP_I2C_SDA=GPIO_NUM_4`、`BSP_I2C_SCL=GPIO_NUM_5` |
| 器件 ID 校验 | 读寄存器 `0x00` 应为 `0xE7` | QMA6100P 数据手册；固件 `imuInit()` 先验 ID 再启用 |
| 数据寄存器 | X=0x01, Y=0x03, Z=0x05；active 指令写 0x11=`0xC0` | QMA6100P 数据手册 |
| 量程/精度 | 14bit 左对齐，默认 ±2g，满量程 `0x1FFF`(8191) | 由 `raw>>2` 还原，再折算 g 与 m/s² |

**重要前提**：ESP32-S3-EYE **没有 USB-UART 桥接芯片**，所有 GPIO 已被摄像头/LCD/麦克风/SD/按键占用，**不外接任何传感器**；三轴数据来自板载 QMA6100P。若 IMU 不可用，固件退化为上传芯片内部温度（仍是真实来源），并在日志说明。

---

## 3. 单位与时间核对方法（当堂验证）

### 3.1 单位核对（静止水平放置）
- 理论上：Z 轴 ≈ **+1 g ≈ +9.8 m/s²**，X、Y ≈ 0。
- 固件同时上报 `acc_x_g / acc_x_ms2` 三种形式（raw / g / m/s²），网页三轴面板同屏显示 g 与 m/s²，可直接对照。
- 把板子平放、立起、翻转，观察 Z 与 X/Y 的 g 值变化是否合理（应随之改变，而非恒定或乱跳）。

### 3.2 时间核对（板端时间 vs 服务端接收时间）
- 板端用 NTP 对时，上传 `ts`（毫秒 UTC）+ `iso`（字符串）。
- 服务端记录 `recv_ts`（接收时刻）并算 `skew_ms = board_ts - recv_ts`。
- 网页"状态条"同时显示**板端时间**与**服务端收到时间**；VPS 记录表含"偏差ms"一列，正常情况下偏差应在几百毫秒内（局域网/本地更小）。
- 若 `skew_ms` 异常大（如几万 ms），说明板端未对时或时区/单位错误，需检查 NTP。

### 3.3 一帧观测 = 一条记录
- 每收到一帧真实数据，服务端**落盘一条 NDJSON**（含 `device_id`、`board_ts`、`recv_ts`、`fields`）。
- 网页"VPS 原始记录"面板、`/api/records`、`/api/records.csv` 均可查到；**帧数 = 记录数**，可据此核对"一个真实观测对应一条对应记录"。
- 停采后旧记录仍在，便于回看停采前一刻的数值。

---

## 4. 烧录风险与恢复（操作前必读）

> 用户特别强调：操作要考虑风险。以下每条都是真实会发生的后果。

1. **烧录会覆盖出厂固件（ESP-WHO）。** 这是不可逆的——出厂的相机/人脸演示固件将被本采集固件取代。务必确认你**确实要用这块板做采集**再烧。
2. **该板无 USB-UART 桥接芯片**，程序跑飞/串口打不开时，恢复方式不是插拔 USB，而是 **BOOT+RST 组合**：
   按住 **BOOT** → 按一下 **RST** → 松开 RST → 再松开 BOOT，进入 Firmware Download 模式，再用 Arduino IDE/esptool 烧录。
3. **GPIO3（Module Power LED）风险 —— 第 3 周起本固件会驱动它**：官方文档明确要求 GPIO3 **必须设为开漏输出（open-drain）**，软件**拉高会烧 LED**；V2.1 之前子板无 R83 限流电阻，风险更高（V2.2 已加 R83）。本固件 `led_init()` 已按 `GPIO_MODE_OUTPUT_OD` 配置，**点亮 = 输出低电平**。请勿改成推挽输出，也不要把它初始化为高电平。
4. **Windows 串口独占**：平台占用 COM 口时，Arduino IDE 无法打开。流程必须为：
   `网页点「释放串口」 → Arduino IDE 上传 → 网页点「连接设备」`。
   烧录前先释放，可避免"端口被占用"且无谓地反复重试。
5. **console 必须落在原生 USB（S3 原生 USB）**：本项目 `sdkconfig.defaults` 已设 `CONFIG_ESP_CONSOLE_USB_SERIAL_JTAG=y`，printf 走 USB CDC，USB 口即 COM4。若误设为 UART0，则 USB 口没有输出，平台读不到数据。
6. **备份**：如后续要恢复出厂演示固件，需提前保存/下载官方 `esp-who` 出厂镜像，本仓库不提供该镜像。

---

## 5. 部署入口

| 场景 | 做法 |
|---|---|
| 本机演示 | `npm start`，浏览器开 `http://localhost:8080` |
| 局域网/ VPS | `HOST=0.0.0.0 PORT=8080 npm start`（或改 `config.json` 的 `host`/`httpPort`），防火墙放行对应端口 |
| 板端指向 | 改 `firmware/s3eye_imu_idf/main/app_config.h` 里的 `APP_SERVER_HOST` / `APP_SERVER_PORT` 为服务端 IP |
| 各组独立空间 | 改 `DEVICE_ID`（如 `S3EYE-GROUP01`），落盘记录按 `device_id` 区分，互不混淆 |
| 本组身份校验 | 服务端 `config.json` 的 `expectedDeviceId` 设为同一 `DEVICE_ID`；前端状态条实时显示「✓ 本组设备 / ⚠ 非本组设备」，可当场证明数据来自本组设备、页面未写死数值 |

> **核对数据来自本组设备**是作业的硬性要求。把板端 `DEVICE_ID` 与服务端 `expectedDeviceId` 设为同一字符串后，任何邻组推到同一 VPS 的数据都会被标记为「非本组」，既不会混显，也不会被丢弃（保留在 VPS 记录里且 `device_id` 可区分），便于当堂核对。

> 部署在 VPS 时，WiFi 固件的 `SERVER_HOST` 填 VPS 公网/内网 IP，`SERVER_PORT` 与服务端一致；若 VPS 失败，可先用本机 `0.0.0.0` 调试通过，再切 VPS。

### 5.1 下行通道：USB 与 WiFi 双路（开发板不必插在服务器电脑上）

服务端 → 开发板的命令（远程采集、求助回应、暂停上报）有两条通道：

| 情况 | 走哪条 | 说明 |
|------|--------|------|
| 串口已连接 | **USB 串口**（优先） | 低延迟；命令不进队列 |
| 串口未连接、板端在轮询 | **WiFi 轮询** | 板端每 `CMD_POLL_INTERVAL_MS`（默认 400ms）`GET /api/cmd` 取命令 |
| 两者都不可用 | 命令**入队 15 秒** | 板端上线即取走；否则作废并按超时处理 |

因此**开发板不需要插在服务器电脑上**——只要两者在同一个局域网：
上行用 `POST /api/data`，下行用 `GET /api/cmd`，闭环完整（实时数据 + 远程采集 + 教学求助）。

> 前提：`app_config.h` 填好 WiFi 凭据（`APP_WIFI_SSID` / `APP_WIFI_PASS`）与 `APP_SERVER_HOST`，
> 且服务器电脑放行 8080 入站。**命令入队 ≠ 已送达**：只有串口写出成功或板端确实在轮询才算可送达，
> 否则界面如实提示"尚未送达"，绝不声称对方已收到。

---

## 6. 运行与演示步骤（一人一设备验证）

1. **准备**：安装驱动（本板为原生 USB，VID 303A，无需 CH340/CP210x 驱动）；装好 `serialport`、`ws`（`npm install`）。
2. **烧录**：按第 4 节流程，先在网页点「释放串口」释放 COM4，再用 ESP-IDF 烧录（环境在 `C:\Espressif`）：
   ```bash
   npm run firmware:flash      # = idf.py build + flash -p COM4
   # 或分步：npm run firmware:build  然后  npm run firmware:flash
   ```
   烧录前在 `firmware/s3eye_imu_idf/main/app_config.h` 填好 WiFi、`APP_SERVER_HOST`（服务端局域网 IP）与 `APP_DEVICE_ID`。
3. **启动服务**：`npm start`，确认控制台无 `EADDRINUSE`。
4. **当堂验证一个传感源（IMU）**：
   - 板子上电 → 网页状态变绿，三轴面板出现 g / m/s² 数值；
   - 平放板子，验证 Z≈1g、X/Y≈0（单位核对）；
   - 打开"VPS 原始记录 → 查询本组"，确认**记录数与上报帧数一致**（一人一记录）；
   - 停止采集（断电或暂停程序），页面出现「未更新」徽章并**保留旧时间与末值**；重新采集后恢复实时。
   - 物理拔掉 USB → 页面**立即清空**，无任何模拟数据。
5. **导出留痕**：记录面板「导出 CSV」可下载 `data/records.csv` 作为提交佐证。

---

## 6.1 嵌入式调试过程说明（教师要求）

当"板子插着却看不到数据"时，按以下顺序定位，平台已内置对应工具（网页「诊断」「波特率探测」按钮）：

| 步骤 | 观察点 | 结论 |
|---|---|---|
| 1 | 网页「诊断」→ `bytesReceived` | 0 = 固件没往该口输出；>0 但 0 行有效 = 格式/换行问题 |
| 2 | 串口 VID | `303A` = S3 原生 USB（波特率无效）；`1a86/10c4` = 外挂芯片（波特率必须匹配） |
| 3 | 「波特率探测」逐个波特率监听 | 全部 0 字节 → 固件未输出到该口（S3 需 `USB CDC On Boot=Enabled`） |
| 4 | 任意串口监视器（如 `npm run firmware:monitor` / 串口调试助手） | 有输出而平台没有 → 监视器独占了串口，先关闭再连网页 |
| 5 | 板子 RST 键 | 看是否打印启动日志，判断 console 是否在 USB 口 |

**本板（ESP32-S3-EYE）的实测结论**：无 USB-UART 桥接芯片，出厂 ESP-IDF 固件的 console 默认在 UART0，因此**从 USB 口读不到它的输出**。这正是采用 **WiFi 独立网络上传**（而非依赖 USB 串口）的原因——既绕开该限制，又满足"独立网络上传"的作业要求。

**无线侧调试**：板端串口日志会打印 `[wifi] IP=… RSSI=…`、`[http] 200 成功=N 失败=M`；服务端 `/api/diag` 与网页「VPS 原始记录」可确认数据是否落盘；两端时间用 `skew_ms` 对照。

### 6.2 WiFi 独立网络连通性排查（2026-09-23 实测记录）

要让板子**脱离 USB**、走 WiFi 独立网络上报，本组遇到的障碍与逐项排查：

| # | 排查项 | 方法 | 结果 |
|---|--------|------|------|
| 1 | 服务器电脑有无线网卡吗 | `netsh wlan show drivers`、`netsh interface show interface` | **没有**，只有一块有线网卡（`10.1.41.112/24`，网关 `10.1.41.254`） |
| 2 | 学校 WiFi 与有线网互通吗 | 手机连 `SZIT-WLAN` 后浏览器打开 `http://10.1.41.112:8080` | **能打开** → 两网之间有路由、**没有客户端隔离** |
| 3 | 防火墙放行了吗 | `netsh advfirewall firewall show rule name=all dir=in` | ❌ `node.exe` 规则**只覆盖「公用」**，而以太网是**「专用」** → 入站 8080 会被丢包。已补规则 `IMU Monitor 8080 LocalSubnet`（域/专用/公用，`remoteip=localsubnet`） |
| 4 | 板子能看到这个 SSID 吗 | 固件内置 2.4GHz 扫描（`WIFI_SCAN_ON_BOOT`） | ❌ **扫到 14 个 2.4GHz 网络，`SZIT-WLAN` 不在其中** |

**根因**：`SZIT-WLAN` **只广播 5GHz**（手机 WiFi 详情里「频率」显示 `5 GHz`），
而 **ESP32-S3 只支持 2.4GHz** —— 芯片硬件限制，无法通过配置解决。

**排查中踩到的两个固件陷阱**（已修复，提交 `aa9b6ea`）：

1. `esp_wifi_start()` 会触发 `STA_START` 事件并**立即发起连接**。此时
   `esp_wifi_scan_start()` 拿不到结果，`esp_wifi_set_config()` 返回
   `ESP_ERR_WIFI_STATE`；若外面套了 `ESP_ERROR_CHECK` 会直接 `abort()`，
   表现为**开机循环崩溃**。
2. `esp_wifi_set_config()` 会把配置**写入 NVS**，因此从第二次开机起，
   `esp_wifi_start()` 就用 NVS 里的旧配置自动连接，STA 长期停在 connecting。

**解法**：新增 `s_wifi_paused` 标志，在 `STA_START` / `STA_DISCONNECTED`
事件处理里抑制自动重连，让 STA 停在空闲态再扫描；扫完清标志再连。
同时把 `set_config` 的 `ESP_ERROR_CHECK` 降级为告警，避免配置失败拖垮整机。

**当时的结论**：本组学校 WiFi 无法用于板端独立联网。

---

#### ✅ 后续进展：已跑通（2026-09-28 实测）

上述阻塞**已经解决**，板子现在**确实在走 WiFi 独立网络上报**：

| 检查项 | 实测值 |
|--------|--------|
| 板端 IP | `10.1.41.123`（与服务器 `10.1.41.112` 同网段） |
| 上行 | `transport: wifi`（`/api/state`） |
| 下行 | `wifiPolling: true`，`pollCount` 持续增长 |
| 板端日志 | `上传成功 成功=1771 失败=248` |

**证明"确实是独立网络、不是 USB 冒充"的方法**（可当堂复现）：

```bash
# 1) 记录当前帧号
curl -s http://127.0.0.1:8080/api/state        # 看 seq

# 2) 释放串口 —— 等价于"拔掉 USB"
curl -s -X POST http://127.0.0.1:8080/api/disconnect

# 3) 等十几秒再看：seq 仍在增长，说明数据来自 WiFi
curl -s http://127.0.0.1:8080/api/state        # transport 仍为 wifi，seq 继续增大
```

实测：释放串口后 12 秒，`seq` 从 2487 增至 2570（+83 帧），`transport` 保持 `wifi`。
**串口断开而数据不断 —— 这是"独立网络上传"最直接的证据。**

> 顺带修掉一个会破坏「一帧观测 = 一条记录」的真 bug：串口读取处调用
> `handleLine()` 时漏传来源标记，导致串口数据被标成 `wifi`，且「串口优先」
> 规则的判断条件永远不成立 —— 双通道同时在线时同一帧被记录两次
> （实测 228 行里 107 行重复）。详见提交 `911d777`。

**已知交互**：摄像头推流与 IMU 上报共用同一条 WiFi 链路，推流会分走一部分
上行带宽。对照实验（每档 18 秒）显示摄像头关闭时 IMU 约 7.1~8.0 条/秒，
推流时 4.5~7.6 条/秒，**波动较大**，主因是校园 WiFi 链路质量本身。
需要完整采样率时可先停推流。详见 §11.7。

---

## 7. 自检脚本（共 110 项，全部通过）

> **跑自检前不必拔开发板**：测试实例统一使用 `test/.test-config.json` 隔离配置
> （`autoDetect:false`）。若让测试实例连上真实板子，板子持续上报会使
> "停采保留"类断言失效 —— 那是**假失败**，不是代码问题（2026-09-28 已定位并修复）。

```bash
# 需先在 8080 启动服务：npm start
node test/parse-test.js       # 10 项  通用解析：JSON/键值/中文键/误解析防护
node test/e2e-test.js         # 14 项  空状态 / 上报 / 停采保留 / 断开清空
                              #        （E2E_PORT=8081 可自起隔离服务，不占用 8080）
node test/feature-test.js     # 14 项  诊断接口 / 录制导出 / CSV

# 自带服务，无需先启动（各自用独立端口）
node test/storage-test.js     # 19 项  落盘 + 查询 + 停采保留
node test/ws-test.js          #  9 项  WebSocket sample/stale/cleared 推送结构
node test/acceptance-test.js  # 12 项  全链路验收：固件形状数据→落盘→页面→停采
node test/verify-test.js      #  6 项  本组设备身份校验（本组/非本组/关闭校验）
node test/help-test.js        # 26 项  第 3 周教学求助闭环（状态不前进 / 回执确认 / 不污染数据链路）
```

---

## 8. 提交清单（作业要求）

- [x] **板端代码**：`firmware/s3eye_imu_idf/`（ESP-IDF 工程，`main/main.c` + `main/app_config.h`：`APP_DEVICE_ID`、QMA6100P IMU 读取、NTP 对时、WiFi 上传 + USB 串口兜底）
- [x] **服务端代码**：`server.js`（接收 / NDJSON 落盘 / 查询接口 / WebSocket 推送 / 三态策略 / 身份校验）
- [x] **网页代码**：`public/index.html` `app.js` `style.css`（三轴展示、未更新提示、VPS 查询、本组校验；**未写死任何数值**）
- [x] **部署入口**：§5（`HOST`/`PORT` 环境变量、`config.json`、板端 `SERVER_HOST` 对照）
- [x] **一帧真实观测 ↔ 一条对应记录**：§3.3 + 「VPS 原始记录」面板 + `/api/records`
- [x] **个人修改与运行说明**：§0.1 个人必改项 + §6 运行步骤
- [x] **嵌入式调试过程说明**：§6.1
- [x] **备用路径（无 VPS）**：§5（本机 `0.0.0.0` 当服务器）
- [x] **（第 2 周）远程采集功能**：`#collect` 页 + `POST /api/collect` + 板端 `collect_once`（§9）
- [x] **（第 2 周）请求—设备回执—新观测记录**：`/api/collect` 状态机 + 带 `request_id` 的落盘观测
- [x] **（第 2 周）首版状态图**：[`docs/week2-remote-collect.md`](docs/week2-remote-collect.md)
- [x] **（第 2 周）向个人项目迁移（为某个动作加执行结果追踪）**：[`docs/week2-remote-collect.md`](docs/week2-remote-collect.md) §八（唯一 id + 执行者回执 + 带同一 id 的新证据，三件套）
- [x] **（第 3 周）实体按键与反馈**：板端 `btn_task`（ADC 自适应校准）+ `ui_task`（LED 快闪/慢闪 + ST7789 中文状态）+ `lcd_font.h`（自动生成字模）
- [x] **（第 3 周）双向交互与取消**：`#help` 页 + `GET/POST /api/help` + 板端 `viewer_ack` / `help_cancel`
- [x] **（第 3 周）任务说明、走查与改进记录**：§10 + [`docs/week3-button-feedback.md`](docs/week3-button-feedback.md)（状态图/时序图/实测/迁移）

> 提交前只需完成 **§0.1 的三处个人必改项**（WiFi、`SERVER_HOST`、`DEVICE_ID` ↔ `expectedDeviceId`），其余代码开箱即用。

---

## 9. 第 2 周：Web 远程采集指令与执行结果反馈

### 9.1 本周问题的答案

> 点击「采集一次最新数据」，怎样证明开发板进行了**新采集**，而非页面重新显示了数据库中的**旧值**？

**页面不读数据库最后一条当结果，只认带本次 `request_id` 的观测。**
数据库里的旧记录**根本不含这个 id**，物理上无法冒充。四条证据：

| # | 证据 | 实测 |
|---|------|------|
| ① | `request_id` 回环（服务端生成 → 下发 → 板端原样回传） | `req-20260918-102921-0001` |
| ② | 板端 `seq` 严格递增（证明是新采样，不是重发旧帧） | 926 → 927 |
| ③ | 观测到达时刻晚于命令下发时刻 | ✅ |
| ④ | 页面只渲染带该 id 的观测；超时明确显示「没有新观测」 | ✅ 不回退显示旧值 |

界面上 ①②③ **逐条打勾展示**。

### 9.2 关键设计

- **命令通道独立于数据通道**：暂停周期上报后，命令通道仍然有效 —— 这正是当堂验证要考察的点
- **观测 = 普通数据帧 + `request_id`**：落盘 / 展示 / 历史查询全部复用，无需新增解析分支
- **未改动底层通信协议**：只在现有串口之上叠加一层命令语义
- **本机即服务器**：浏览器可在局域网任意设备打开页面点按钮，命令照样下发到开发板

### 9.3 当堂验证步骤与实测

| 步骤 | 操作 | 预期 | 实测 |
|------|------|------|------|
| 1 | 点「暂停周期上报」 | 曲线停止刷新，命令通道保持 | ✅ 数据停止，`reportPaused=true` |
| 2 | 保持暂停，点「采集一次最新数据」 | 收到**新观测**，带 `request_id` | ✅ `completed`，seq **1043→1044** |
| 3 | 改变开发板姿态后采集 | 新观测反映当前姿态 | ✅ 数值随姿态变化 |
| 4 | 关闭/断开设备后采集 | 等待后**超时**，旧值**不能**被标成本次完成 | ✅ `timeout`，观测区为空 |
| 5 | 连续点击多次 | 每次独立 `request_id`，各自采样 | ✅ 3 次独立 id，seq 1793→94 / 1795→96 / 1797→98 |

> **超时 ≠ 硬件故障** —— 界面明确提示，只报告「本次未收到新观测」。

### 9.4 模拟模式（备用路径）

`config.json` 的 `mockDevice: true` 让服务端自答回执与观测，用于无板联调。
**所有模拟结果都带 `simulated` 标记**，界面显示红色「模拟」徽章，**绝不冒充实物命令**。

### 9.5 交付物

- **远程采集功能**：`#collect` 页 + `POST /api/collect` + 板端 `collect_once`
- **请求—设备回执—新观测记录**：`/api/collect` 列表 + 落盘的观测记录（带 `request_id`）
- **首版状态图**：[`docs/week2-remote-collect.md`](docs/week2-remote-collect.md)（mermaid 状态机 + 时序图）

---

## 10. 第 3 周：按键触发与物理反馈闭环

### 10.1 本周问题的答案：三种反馈，三层含义

> 佩戴者按下按键，**自己**和**查看信息的人**分别应获得什么反馈？

| 阶段 | 谁看到 | 形式 | 依赖网络？ |
|------|--------|------|-----------|
| ① **本地确认** | 佩戴者 | 板端 **LED 快闪** + 屏幕「求助已发送」 | ❌ **完全不依赖** |
| ② **远端接收** | 查看者 | 网页出现求助 + 导航红点 | ✅ |
| ③ **查看者回应** | 双方 | 网页点「我已收到」→ 板端 **LED 慢闪** + 屏幕「对方已收到」 | ✅ |

**三者不可颠倒、不可伪造**：① 在按下瞬间完成；② 只有服务端真收到才出现；③ 只有板端真收到 `viewer_ack` 才显示。

### 10.2 硬件依据（官方 ESP32-S3-EYE v2.2 用户指南 + esp-bsp）

| 用途 | 引脚 | 关键约束 |
|------|------|----------|
| 功能按键（ADC 电阻分压，6 个键共用一个通道） | **GPIO1** (ADC1_CH0) | 无键时接近满量程；固件上电自适应校准阈值 |
| Module Power LED（仅 1 颗） | **GPIO3** | ★ **必须开漏输出**，拉高会烧 LED |
| LCD 1.3" 240×240 ST7789 | PCLK=21 / MOSI=47 / DC=43 / CS=44 / 背光=48 | SPI3 |
| 蜂鸣器 | **板载没有** | 实体反馈用 LED + 屏幕实现 |

> **与老师开发板的差异**：本板按键是 **ADC 电阻分压式**（非独立 GPIO），且**没有蜂鸣器**。
> 因此用 **LED + LCD** 完成"实体反馈输出"，功能等价。

### 10.3 协议（叠加在既有链路上，未改传输层）

```jsonc
// 上行：板端 → 服务端（复用数据帧同一条 USB/WiFi 链路）
{"type":"help","event":"request","help_id":"help-20260921-101000-0001","device":"...","seq":130,...}
{"type":"help","event":"cancel","help_id":"help-...",...}
// 下行：服务端 → 板端
{"cmd":"viewer_ack","request_id":"help-..."}   // 查看者已回应
{"cmd":"help_cancel","request_id":"help-..."}  // 查看者取消
// 板端回执（复用既有 ack 通道）
{"type":"ack","request_id":"help-...","status":"ack_shown"}
```

> `request_id` 以 `help-` 开头，服务端据此把回执路由到**求助模块**，形成"板端已确认显示"的最终证据。

### 10.4 状态图

- **板端**：`空闲 → 求助已发送 →（收到 viewer_ack）对方已收到 /（再次按键）已取消`
- **服务端**：`idle → received → acknowledged`，异常分支 `cancelled`；命令通道不可用时**状态不前进**

完整 mermaid 状态图与时序图见 [`docs/week3-button-feedback.md`](docs/week3-button-feedback.md)。

### 10.5 实体反馈对照表

| 板端状态 | LED（GPIO3） | 屏幕（240×240） |
|----------|--------------|------------------|
| 空闲 | 灭 | 黑底「空闲」 |
| 求助已发送 | **快闪**（200ms 周期） | 红底「求助已发送 / 等待回应」 |
| 对方已收到 | **慢闪**（900ms 周期） | 绿底「对方已收到」 |
| 已取消 | 灭 | 灰底「已取消」 |

### 10.6 当堂验证（两条硬指标）

| # | 指标 | 实现保证 |
|---|------|----------|
| ① | **断开外网后，本地仍能确认按键已触发** | `on_button_press()` 先改屏幕/LED，**之后**才尝试上报；`led_init/lcd_init/btn_task` 都在 `wifi_init()` **之前**启动 |
| ② | **无远端接收证据时不得显示「对方已收到」** | 服务端 `createHelpAck()` 在无进行中求助时直接拒绝；串口未打开时**状态不前进**并明确提示"未送达"；板端只在 `cmd=="viewer_ack"` 分支改屏幕 |

**服务端实测（curl 模拟板端上报）**：

```
1) 初始            status=idle
2) 板端上报求助     status=received  help_id=help-...-0001  seq=123
3) 点「已收到」(无串口)  ok=False  status=received（不前进）  ack_channel_ok=False
                     note=⚠ 回应未送达设备：命令通道不可用（串口未打开）。板端不会显示「对方已收到」。
4) 板端取消        status=cancelled
5) 模拟模式回应     status=acknowledged  mockDevice=True
6) 板端回执 ack_shown  ack_delivered=True
事件历史：received → ack_failed → cancelled → received → ack_mock → reset → received → ack_delivered
```

**实物按键验证进展**：

- ✅ **已确认（2026-09-28 佩戴者实测）**：按下板上功能键 → **Web 端出现响应**（求助被服务端接收并显示在页面上）。
- ⏳ **仍需补验**：① 板端 LED 快闪 + 屏幕「求助已发送」的目视确认；② 网页点「我已收到」→ 板端显示「对方已收到」；
  ③ 求助中再按键 → 板端「已取消」；④ **拔掉网线后按键，本地反馈照常**（当堂硬指标① 的最终证据）。

> 服务端求助事件仅存内存、不落盘，服务重启即清零；上述"已确认"项为佩戴者口述，未留存日志。
> 需要可提交的日志证据时，请在服务运行中重按一次并同时抓板端串口日志。

### 10.7 走查与改进记录

| 发现 | 原因 | 改进 |
|------|------|------|
| 加了 `REQUIRES esp_adc esp_lcd ...` 后 `esp_timer.h` 找不到 | main 组件的默认依赖被显式 `REQUIRES` 覆盖 | 撤销 `REQUIRES`，main 自动获得全部组件 |
| 编译期 `CreateProcess failed`（ccache 无法被 ninja 拉起） | 手工经 PowerShell `export.ps1` 准备环境时，ninja 拉不起 ccache | 改用项目自带的 `npm run firmware:build`（`scripts/idfwrap.py`）即正常。该问题只出现在手工 export 的路径上；实测编译产物 0xec050 字节 |
| 网页可能"谎报"对方已收到 | 原设计只看点击动作 | 增加**板端回执** `ack_shown` → `ack_delivered` 三态（等待/是/否），界面明确区分 |

### 10.8 向个人项目迁移（确认/取消机制）

确认/取消已抽象为「**`help_id` + 状态机 + 回执**」三段式，迁移时只需替换三个部件，协议字段与状态语义可原样复用：

| 部件 | 本周实现 | 可替换为 |
|------|----------|----------|
| 触发源 | 板载功能按键（ADC） | 触摸 / 语音唤醒 / 传感器阈值 |
| 反馈执行器 | GPIO3 LED + ST7789 屏幕 | 马达 / 蜂鸣器 / 更大屏幕 |
| 传输通道 | USB 串口 + WiFi HTTP | MQTT / WebSocket / 4G 模组 |

> 关键约束不变：**本地确认必须先于且独立于网络**；**没有回执就不宣称对方已收到**。

---

## 11. 扩展功能：板载摄像头实时画面（超出作业要求）

### 11.1 做了什么

新增「摄像头」页：点「开启实时画面」即可看到开发板 **OV2640** 的实时画面；
可调**分辨率 / 画质 / 帧率**；另有**高清单张抓拍**（拍完可下载），
抓拍时临时切到高分辨率、**拍完自动切回直播分辨率，不打断直播**。

### 11.2 架构：不给板子写 HTTP 服务

板子始终是 **HTTP 客户端**（服务端连不上它），所以没有走"板子自己开视频流服务器"
的常规路线，而是：

```
板端抓帧 → JPEG → base64 内联 JSON → 复用既有上行链路（USB 串口 / WiFi）
   → 服务端保留最近一帧 + MJPEG 转发
   → 浏览器 <img src="/api/cam.mjpg">（原生支持 multipart/x-mixed-replace）
```

**好处**：不新增传输层；**串口与 WiFi 两种传输下同一套逻辑都成立**
（实测纯 WiFi 下可正常推流，速率约 2.8 fps）。

### 11.3 硬件依据（均来自官方，非猜测）

| 项 | 值 | 来源 |
|----|----|------|
| 摄像头 | OV2640，200 万像素，DVP 并口 | ESP32-S3-EYE 官方用户指南 |
| XCLK / PCLK / VSYNC / HREF | 15 / 13 / 6 / 7 | esp-bsp `bsp/esp32_s3_eye/include/bsp/esp32_s3_eye.h` |
| D0–D7 | 11, 9, 8, 10, 12, 18, 17, 16 | 同上 |
| **PWDN / RESET** | **未连接（填 -1）** | 同上 |
| PSRAM | 8MB **Octal**（ESP32-S3R8） | 官方指南规格表 |

> ⚠️ **易错点**：`esp32-camera` 自带测试文件里写的是 `PWDN=43 / RESET=44`，
> 那是**别的板子**。S3-EYE 上 **GPIO43/44 是 LCD 的 DC/CS**，照抄会把屏幕搞坏。

### 11.4 实现中真正卡住的三处（均已解决）

1. **I2C 驱动冲突** —— IMU 用新版 `i2c_master` 驱动，而组件的 `sccb.c` 用旧版
   `driver/i2c.h`，两套驱动不能同装一个端口；偏偏摄像头 SCCB（GPIO4/5）与 IMU
   **共用同一条总线**。解法：组件在 IDF≥5.4 下会编译 `sccb-ng.c`（走新版驱动），
   并支持 `pin_sccb_sda=-1 + sccb_i2c_port=N` **复用已有总线**，无需改 IMU 代码。
2. **符号冲突** —— 本模块原函数名 `cam_init` 与组件导出的同名公开符号撞车，
   导致组件内部调用被链接到本模块，报 `cam_hal: cam_init(538): config pointer
   is invalid`（指针明明非空却报 NULL）。解法：全部加 `cam_stream_` 前缀。
3. **分区放不下** —— 加入组件后固件 1.04MB，默认 1MB app 分区装不下。
   解法：`sdkconfig.defaults` 改用 large 分区（1.5MB）。

### 11.5 如实性：分辨率以实际字节为准

`framesize_t` 枚举与网上流传的旧资料**不同**（多了 `QCIF(176x144)`、`320X320`，
导致 QVGA/CIF/VGA 索引整体后移）：

| 索引 | 旧资料 | **实际** |
|------|--------|---------|
| 5 | 320x240 | 240x240 |
| 6 | 400x296 | **320x240（QVGA）** |
| 10 | 1024x768 | **640x480（VGA）** |

因此**不信上报值**：服务端直接解析 JPEG 头（SOF0）取真实宽高，
页面上显示的分辨率**不可能与实际画面不符**。

### 11.6 接口

| 接口 | 说明 |
|------|------|
| `GET /api/cam` | 状态（帧数 / 帧号 / 分辨率 / 单帧大小 / 观看者 / 快照信息） |
| `POST /api/cam` | `{"action":"start"｜"stop"｜"set"｜"shot", ...}` |
| `GET /api/cam.jpg` | 最近一帧 JPEG |
| `GET /api/cam.mjpg` | MJPEG 实时流 |
| `GET /api/cam/snapshot.jpg` | 手动抓拍的那一张（可下载） |

板端命令：`cam_on` / `cam_off` / `cam_shot` / `cam_set` / `cam_status`

### 11.7 与 IMU 上报的相互影响（实测）

两者共用同一条上行链路，推流会占用带宽。2026-09-28 做了对照实验
（每档 18 秒，看落盘记录数）：

| 场景 | IMU 记录速率 |
|------|-------------|
| 摄像头关闭 | **7.1 ~ 8.0 条/秒**（复测两次） |
| 推流中 QVGA@5fps | 7.6 条/秒 |
| 推流中 QVGA@2fps | 6.5 条/秒 |
| 推流中 240x240@2fps | 4.5 条/秒 |

> **数据波动较大**（同一条件下复测相差约 15%），且更省的分辨率反而更低 ——
> 说明主要影响因素是校园 WiFi 链路本身的质量，而不只是推流开销。
> 结论只能定性：**推流会分走一部分上行带宽，建议需要完整采样率时先停推流。**

**关于上报速率本身**：板端目标周期 100ms（10Hz），实测帧间隔中位数约 108ms
—— 即**单帧的上报开销（printf + HTTP POST）不到 100ms**，不是瓶颈。
未达 10Hz 的差额主要来自链路抖动与任务调度，属于正常范围。

> 曾一度认为"板端每帧新建 HTTP 连接"是主要瓶颈，**该判断有误**：
> 帧间隔中位数 108ms 已接近 100ms 目标周期，说明每帧开销很小。
> 开 keep-alive 或批量上报的收益因此十分有限（估计 +10% 量级），
> 不值得为此改动固件，故未实施。

---

## 12. 第 5—18 周交付物对照（后续周期增量）

> 第 1—4 周见第 0 节对照表与 §1—§11；本节只列后续周期新增内容。
> 每周均有独立提交（`feat(wNN): …`）与可重复执行的自检脚本，明细见
> [`docs/report-合并测试报告.md`](docs/report-合并测试报告.md)。

| 周 | 周任务卡要求 | 本项目交付物 / 证据 | 自检 |
|---|---|---|---|
| 5 | 按键说话 → 识别 → 复用前周任务 → 语音播报；无声/失败/超时反馈 | `voice_assistant.js`；页面「语音助手」四阶段；`/api/voice/ask`、`/api/voice/transcript`、`/api/voice/tts`；服务端适配槽密钥只留环境变量 | `test/voice-test.js` 8/8 |
| 6 | 有限多轮澄清、任务取消、迟到结果隔离、request_id 时序 | `nl_assistant.js` 会话；`/api/voice/task`、`/api/voice/stop`、`/api/task-log`；迟到观测只留档不复活 | `test/task-control-test.js` 13/13 |
| 7 | 按需取图、采集时间、四态、最少保留 | `server.js` 快照请求表；`/api/snapshot*`；启发式可用性预检（标注非模型）；回放强制 `replay` | `test/snapshot-test.js` 11/11 |
| 8 | 真实模型推理、标签/分数/拒识、人工纠正 | `vision_assistant.js`；保底任务画面可用性/遮挡；`score_type=raw_unclibrated`；纠正保留原结果 | `test/vision-test.js` 8/8 |
| 9 | 视觉事件触发主动询问、确认/忽略、首轮完整测试 | `prompt_manager.js`；`/api/prompts`；`/api/test-run` 记录 T 用例 | `test/proactive-test.js` 10/10 |
| 10 | 多源独立状态、数据年龄、no_fix 不等于故障、补传按原时间 | `source_tracker.js`；`/api/sources`、`/api/source-event`；五态与 `backfill` 标记 | `test/multisource-test.js` 9/9 |
| 11 | 观测/派生/决策三层、规则时间窗、已知事实＋待确认 | `context_engine.js`；`/api/context`；遮挡不解释为危险 | `test/context-test.js` 9/9 |
| 12 | 确认/纠正/忽略/稍后/恢复默认、偏好版本回退 | `preference_store.js`；`/api/preferences*`；前后对照计数 | `test/preference-test.js` 11/11 |
| 13 | 运行位置清单、目标端接入、本地/联网能力路由 | `capability_router.js`；`/api/capabilities*`、`/api/device-inference`；断网降级 | `test/capability-test.js` 10/10 |
| 14 | 在线/待发送/已接收/失败、原时间补传、队列满 | `outbox.js`；`/api/link`、`/api/outbox*`；补传落盘 `backfill` | `test/offline-test.js` 10/10 |
| 15 | 事件去重、命令有效期、取消优先级、乱序处理 | `event_store.js`；`/api/event`、`/api/events`；未送达请求 `expired` 收尾 | `test/dedup-test.js` 9/9 |
| 16 | 第二轮任务测试、与第 9 周对照、指标计算 | `ux_metrics.js`；`/api/metrics`、`/api/tests/compare`、`/api/user-tests`（T12 缺字段拒绝） | `test/ux-test.js` 15/15 |
| 17 | 证据驱动的改进、个人项目迁移、回归 | 指标口径修正（受理/设备反馈拆分、skip 不计分母）；`migration/confirm-cancel.js` | `test/migration-test.js` 8/8 |
| 18 | 现场验收、成果归档、联合复盘 | `/api/acceptance` 清单；`docs/week18-acceptance.md`；`docs/report-合并测试报告.md` | 全量 16 脚本 / 180 项 |

### 12.1 待补验清单（不在提交中冒充通过）

1. 板端 `snap_once`（按需快照）与 `stop_collect`（执行中取消）固件支持；
2. 真实视觉基线、LLM、ASR、TTS 授权服务实测（当前适配槽 + mock 验证降级路径）；
3. 目标端（ESP-DL 等）运行包实物验收（`/api/device-inference` 目前 `verified=false`）；
4. 真人同伴任务测试（T12）及现场小修改（未组织即不显示成功率）；
5. 真实断网/恢复（非注入）与真板指标重测；
6. 板载麦克风录音（当前语音输入在浏览器近端）。
