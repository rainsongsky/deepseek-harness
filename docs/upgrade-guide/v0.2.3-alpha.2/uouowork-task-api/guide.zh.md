---
kind: upgrade-guide
description: "Uouo Work Harness API 新增经认证的草稿 Task 交接和仅限所有者的状态读取。"
---

# Uouo Work Harness Task 交接 API

[English](guide.md) | 中文

## 变更

Uouo Work Harness API 现在支持经认证的草稿 Task 创建和仅限所有者的状态读取。现有客户端无需修改；启用该 Connector 的部署需要运行包含对应 API 和 Agent Task 仓储的 Uouo.Work 服务端。

## 迁移

1. 启用 `@deepseek-ai/dsh-uouowork` Task 工具前，先部署提供 `POST /api/v1/harness/tenants/:tenantId/tasks` 和 `GET /api/v1/harness/tenants/:tenantId/tasks/:taskId` 的 Uouo.Work 服务端。
2. 确认 Harness Session 成员可以创建草稿并读取状态。用户必须在 Uouo.Work 中启动 Task；该 API 不会规划或执行业务工作。
