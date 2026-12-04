# 第 8 周任务说明：把视觉推理结果变成可理解反馈

> 课程：《AI 交互原型与用户体验设计》· 单元 3「视觉感知与事件反馈」
> 周任务卡：第 8 周 · 理论 1＋实践 3 学时
> 本周问题：模型返回一个标签和分数，系统应该如何表达「看到了什么」和「还有什么不能确定」？

## 1. 保底任务与模型接入

- 共同保底任务：**画面可用性 / 遮挡识别**（标签集 `usable | occluded`）；场景粗分类为拓展，未登记。
- 服务端适配槽：`EYE_VISION_BASE_URL / EYE_VISION_API_KEY / EYE_VISION_MODEL`，
  `POST {base}/analyze {image_b64, task:"usability"}` → `{label, score, model_version}`。
  密钥只留服务端环境变量；教师基线与学生候选模型使用**同一接口**。
- 未配置模型 → `verdict:"unavailable"`，如实说明「没有模型推理」；
  第 7 周的启发式预检（字节量）**绝不冒充模型判断**。

## 2. 结构化结果与分数语义

```json
{
  "task": "usability",
  "input_request_id": "snap-…",      // 输入关联（一一对应）
  "input_source": "live | replay",
  "label": "usable | occluded | null",
  "score": 0.93,
  "score_type": "raw_unclibrated",    // 未经校准的原始分数
  "model_version": "…",
  "verdict": "accepted | rejected | unknown | failed | unavailable",
  "location": "server"
}
```

- **分数不表述为「正确率」或人身风险概率**（课程标准·模型输出边界）；
  反馈文案统一写「原始分数（未经校准）」。
- 低分拒识：`score < visionRejectBelow`（默认 0.6）→ `rejected`，
  回复「本次判断不确定，建议重新采集」，不下确定结论。
- 异常结构（缺标签/分数越界/未登记标签）→ `unknown`，原始响应留档，不伪造标签。
- 服务失败/超时 → `failed`，可重试，不以旧结果冒充。
- 场景类别不转换为精确位置或人身安全判断（遮挡≠危险）。

## 3. 人工纠正与失败样例对照

`POST /api/vision/correct {analysis_id, corrected_label, note}`：
- **原模型结果保留不改写**（label/score/model_version 原样），纠正记录追加
  `{corrected_label, note, corrected_at, by:"user"}`；
- 高分误判样例（如 0.95 分但实际遮挡）由此留档，供第 9/16 周测试对照；
- 任务日志：`vision_analyzed` / `vision_corrected`。

## 4. 接口

| 接口 | 作用 |
| --- | --- |
| `POST /api/vision/analyze {request_id}` | 对一张快照推理（图像字节已清除则如实报错） |
| `POST /api/vision/correct` | 人工纠正 |
| `GET /api/vision/analyses[?request_id=…]` | 分析列表（输入—结果—反馈对应） |
| `GET /api/vision/analysis/{id}` | 单条分析（含纠正记录） |

WS 推送 `type:"vision"`。页面：快照采集成功后「模型推理」按钮 → 结果与纠正入口。

## 5. 自检记录（真实运行）

```text
命令：node test/vision-test.js
结果：8 通过, 0 失败（W1 W1b W2 W3 W4 W5 W6 W7）
回归：node test/snapshot-test.js → 11/11
```

覆盖：正常/低分/高分误判+纠正/异常结构/服务失败/未配置/输入对应。
测试用 mock 模型服务（可控标签与分数），**真实视觉基线接入待模型课提供授权服务后补验**；
静态标签只测界面，不计入真实推理证据（课程口径）。

## 6. 个人项目迁移点

为个人项目的一项模型判断补上**纠错入口**：原结果保留 + 用户纠正追加，
失败样例可回溯——该模式与具体模型无关，可直接复用。