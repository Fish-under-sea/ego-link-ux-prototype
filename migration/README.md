# 确认 / 取消 / 冷却 交互模块（2026-12 · 课程第 17 周抽离）

> 一句话：把主项目验证过的「主动询问 → 确认执行 / 忽略不打扰 / 冷却去重 / 超时作废」抽成**零依赖**模块，
> 换一个场景（温度→风扇）也能直接跑，用于个人项目迁移。

## 实测环境与前置条件

- Node.js v24.18.0（Windows 11 / PowerShell 7）；模块本身无任何依赖，复制 `confirm-cancel.js` 单文件即可用。
- 自检：在仓库根执行 `node test/migration-test.js`（8 项全过，无需启动服务）。

## 用法

```js
const { createConfirmCancel } = require('./migration/confirm-cancel.js');

const flow = createConfirmCancel({
  cooldownMs: 30000,        // 同类询问冷却
  ttlMs: 60000,             // 待回应询问有效期，过期回应无效
  onConfirm: (req) => startFan(),     // 确认后执行（只执行一次）
  onIgnore: (req) => logRefusal(req), // 可选
  prefs: {                  // 可选：接主项目偏好存储（见 preference_store.js）
    allows: (key) => preferenceStore.allows(key),
    countCreated: () => preferenceStore.countCreated(),
    countSuppressed: (r) => preferenceStore.countSuppressed(r),
    recordFeedback: (f) => preferenceStore.recordFeedback(f),
  },
});

const p = flow.request({ key: 'fan_prompt', question: '温度偏高，是否开启风扇？', trigger: 'temp_high' });
if (p) renderPrompt(p);              // null = 被偏好/冷却抑制，不要打扰用户
flow.respond(p.prompt_id, 'confirm'); // 或 'ignore'
```

## 文件用途

| 文件 | 用途 |
| --- | --- |
| `confirm-cancel.js` | 模块本体：状态机（pending/confirmed/ignored/expired）、冷却、TTL、偏好适配、幂等确认 |
| `../test/migration-test.js` | 迁移自检（温度→风扇场景，含时钟注入，不依赖真实等待） |
| `../docs/week17-improvement-migration.md` | 迁移说明、证据驱动的两处指标修正记录 |

## 实测坑点

| 症状 | 处置 |
| --- | --- |
| 冷却用真实时间导致测试要 sleep 30s | 模块支持注入 `now()`，测试用假时钟直接推进 |
| 偏好关闭后仍弹询问 | `request()` 先问 `prefs.allows()`，抑制要计数留痕，否则无法解释「为什么没提醒」 |
| 用户连点确认触发两次动作 | `respond()` 对非 pending 直接拒绝（幂等），不靠 UI 禁用兜底 |
| 忽略后立刻又被问 | 忽略要把 `lastAskedAt` 重置为回应时刻，否则冷却从发起时算起已经快过期 |