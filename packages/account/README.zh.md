---
description: "DeepSeek 账号能力族的包映射：浏览器登录、已存账号授权、为每个 DeepSeek API 请求在账号登录与 API 密钥之间选择的请求鉴权，以及 DeepSeek 官网会话的导入。"
kind: "package-group"
---

# account/：DeepSeek 账号

[English](README.md) | 中文

## 概述

`account/` 组负责 Host 内的 DeepSeek 和 Uouo Work 账号服务。两者都会将授权保存在本地凭据库；Uouo Work 也会把新建 Session 固定绑定到当时选中的租户。DeepSeek 通过 `account` Remote 命名空间提供脱敏状态；Uouo Work 使用 `uouoworkAccount`，以便迁移期间两个服务可以共存。两个 Remote API 都不传递凭据。Desktop 和单操作员 Web profile 挂载 Uouo Work，不加载 DeepSeek Account 登录或模型路由；共享 Web Host 仍只有一个 owner 账号与租户。

## 目录

- [包](#packages)
- [相关文档](#related-documentation)
- [开发备注](#dev-note)

-----

<a id="packages"></a>
## 包

这些包提供账号功能、DeepSeek 请求鉴权与 Uouo Work 租户集成，并可导入用户从 DeepSeek 官网导出的会话；它们的 README 覆盖日常使用，全部约定以子系统参考为准。

| 包 | 角色 | ctx 键 |
|---|---|---|
| [`deepseek-account/`](deepseek-account/README.zh.md) | 浏览器登录、已存授权、Platform 资料、余额与通知读取，以及面向允许目标的仅限 Host 的请求凭据 | `ctx.deepseekAccount` |
| [`deepseek-auth/`](deepseek-auth/README.zh.md) | 面向所有 DeepSeek API 消费方的请求鉴权：按计费方式排定 API 密钥与账号登录的顺序，把每一种绑定到其部署，并释放请求头 | `ctx.deepseekAuth` |
| [`uouowork-account/`](uouowork-account/README.zh.md) | Uouo Work 浏览器登录、已保存的 Platform 授权、租户选择，以及租户范围内的模型目录与推理请求 | `ctx.uouoAccount` |
| [`deepseek-chat-import/`](deepseek-chat-import/README.zh.md) | 在通用设置中从已登录的账号或上传的导出导入 DeepSeek 官网会话，存为所选工作区中的会话 | `ctx.deepseekChatImport` |

-----

<a id="related-documentation"></a>
## 相关文档

先从子系统参考了解账号约定，再看授权所在的凭据库。

- [账号子系统参考](../../docs/subsystems/account.zh.md)——登录状态、请求凭据、Platform 会话投影与生成的 Cordis 接口面。
- [凭据子系统参考](../../docs/subsystems/credentials.zh.md)——保存授权的凭据记录。
- [能力 seam](../../docs/capability-seams.zh.md)——本家族遵循的 Service Definition / Service Provider / Consumer 拆分。
- [生成配置目录](../../docs/config-catalog.zh.md#deepseek-aidsh-deepseek-account)——账号服务的每个受支持字段。

<a id="dev-note"></a>
## 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
