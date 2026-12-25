---
description: "用于 Uouo Work 租户 AI 服务中心目录与推理的模型适配器。"
kind: "package-reference"
---

# @deepseek-ai/dsh-llm-uouowork

[English](README.md) | 中文

## 概述

此适配器注册 `uouowork` 提供方路由，并在界面中显示为 `uouo.work`。模型选择器从当前租户的 AI 服务中心读取目录，推理则通过 `ctx.uouoAccount` 发送，由该服务选择每个 Session 固定绑定的租户。它不会替换 `llm-pi-ai` 或用户自定义的提供方路由。

## 目录

- [使用此包](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用此包

将本插件与 `@deepseek-ai/dsh-uouowork-account`、`@deepseek-ai/dsh-llm` 及附件提供方一起挂载。插件在 `ctx.llm` 注册 `uouowork`，并在界面中显示为 `uouo.work`；模型显示名称来自目录的 `displayName`。每个已配置模型只显示一次。租户配置默认模型时，该目录行使用 `__tenant_default__` 选择 ID，并显示本地化标记；每次请求都会按 Session 租户重新解析此别名后再推理。存活或历史 Session（包括当前未存活的 Session）的模型选择器读取解析后租户的最新目录，不显示“选择后绑定”标记。尚无对话事件的顶层 Session 在切租户后跟随当前租户；已有对话事件的 Session 保留原绑定。旧绑定或失效绑定会在使用时迁移。适配器会重新校验用户选择的 Uouo 模型。

生成请求必须带 `GenerateOptions.sessionId`。缺失或未绑定的 Session 会被拒绝。适配器将消息、system 文本、工具、工具结果、工具调用、温度、最大输出 token 和推理档位映射到 Uouo 完成接口。它会发送 Harness User-Agent，并在整次请求中使用 Session 的租户。支持视觉的目录条目可接收 data URL 图片附件。非流式端点的完整结果会被转换为文本和工具调用分片，并保留服务端提供的用量。

统一退出会取消所有正在运行的 Agent，并保留队列中的收件箱条目供之后查看。退出会清除 bearer 和内存中的 Session 绑定。持久绑定保留，租户仍有效的旧绑定在重新登录后的首次使用时迁移到当前账号与 origin；租户失效或缺失绑定的历史 Session 自动采用当前租户。尚无对话事件的顶层 Session 会跟随新选择的租户；已有对话事件的 Session 保留原绑定。

<a id="model-experience"></a>
## 模型体验

### Uouo 租户请求

#### 模型看到的内容

Uouo 服务收到适配器序列化的同一组组装后对话与当前工具声明。例如，`messages` 数组包含按序排列的 `system`、`developer`、`user`、`assistant` 和 `tool` 项，而 `tools` 携带当前函数 schema。租户信息与账号凭据只用于传输。纯文本模型收到 Harness 对图片的省略投影；视觉模型收到规范化图片。完成接口要求 system 和 developer 消息使用文本，适配器会将这些角色的文本块按顺序用空行合并。工具调用会沿 Harness 常规工具执行路径返回。

#### Token 影响

目录提供的上下文和最大输出值会写入路由元数据。提供方用量会被保留；如果提供方没有输入或输出计数，适配器为缺失计数报告 0。本地 token 估算不会改变请求。

#### KV Cache 影响

适配器不会添加提供方专用的缓存前缀。缓存行为由 Uouo 租户模型端点负责。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 完成接口不支持流式响应，因此用户需等待服务端生成结束后才会看到结果。
- 超出服务端限额的请求会失败，不会删除 Session 历史：每个请求最多 160 条消息、每个文本字段及合并后的 system 指令最多 128,000 个字符、每条工具说明最多 20,000 个字符、JSON 请求体最多 8 MiB、单个图片 data URL 最多 2,340,000 个字符。单条消息不再设置独立的内容块数量上限，内容块数量受 JSON 请求体大小限制。视觉请求支持 PNG、JPEG 和 WebP；不支持 GIF。
- 存活和历史 Session 按其有效绑定租户或当前租户的最新目录解析模型元数据，不显示绑定标记。身份或 origin 过期、缺失绑定的历史 Session 会在使用时迁移到当前租户；推理按该 Session 租户解析 `__tenant_default__`，并由 Uouo 服务端执行访问校验。
- 账号服务会接收模型价格，但当前 LLM 目录类型没有价格字段，适配器不会显示价格。

<a id="dev-note"></a>
### 开发备注

无。
