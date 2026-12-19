---
kind: upgrade-guide
description: "Desktop 登录和租户模型选择从 DeepSeek Account 切换到 Uouo Work。"
---

# Uouo Work 替代 Desktop 账号登录

[English](guide.md) | 中文

## 变更

Desktop 现在使用 Uouo Work 账号登录，并将当前租户绑定到新建的 Harness Session。Desktop bundle 不再包含 `deepseek-account` 登录和模型路由。DeepSeek API Key 和用户配置的第三方模型路由仍可使用。没有租户绑定的旧 Harness Session 可以在模型选择器中显示当前租户模型；用户明确选择一个模型后，该 Session 会绑定到当前租户。Uouo Edge 对话记录不会导入。

## 迁移

1. 启动更新后的 Desktop 应用，并使用 Uouo Work 账号登录。
2. 在账号菜单中选择一个有效租户。在 Models 页面选择租户 AI 服务中心模型，或继续使用已配置的第三方模型服务商。
3. 创建新的 Harness 任务；也可以打开旧的未绑定任务的模型选择器，明确选择一个 Uouo 模型，将该任务绑定到当前租户。仅读取模型目录不会绑定 Session。
4. 如果自定义 `cordis.patch.yml` 引用了 `@deepseek-ai/dsh-deepseek-account`、`@deepseek-ai/dsh-llm-deepseek-account` 或 `llm-deepseek-account`，请删除对应行并使用 Uouo Work Desktop profile。DeepSeek API Key 仍通过 `llm-deepseek` 使用。
5. 确认账号菜单显示 Uouo Work 身份和租户，然后在新任务或旧任务中选择租户模型。
