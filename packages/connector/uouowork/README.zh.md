---
description: "面向 DeepSeek Harness 的租户隔离 Uouo Work skill、只读业务能力与草稿 Task 交接。"
kind: "package-reference"
---

# @deepseek-ai/dsh-uouowork

[English](README.md) | 中文

## 目录

- [概述](#summary)
- [使用此包](#use-this-package)
- [查看实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="summary"></a>
## 概述

在 Harness 中使用租户已发布的 Uouo Work Skills 和只读业务能力。可通过 Uouo Work 现有 Agent 流程创建并续接八个业务域的草稿 Task，再读取任务状态和待审批范围。供应链规划可创建 Task 关联的补货记录、读取补货/调拨/采购事实并保存待复核提案。只有 Uouo Work 确认 Workflow 已审批后，才能提交或对账已准备的供应链动作；成员检查、用户确认和审计仍由 Uouo Work 执行。

<a id="use-this-package"></a>
## 使用此包

skill 提供方只为请求它的 Session 列出包含已存储说明正文的租户条目。发现和加载都使用该 Session 不可变的租户绑定，因此切换当前租户不会改变已有任务的说明。

销售、生产、供应链和通用业务运营 preset 根据 Uouo Work 服务端目录中的业务域标签筛选 Skills：销售使用产品、合作伙伴、消息、群组和工作流；生产使用产品、工作流和供应链；供应链使用供应链、产品、合作伙伴和工作流；通用业务运营覆盖八个业务域。租户新 Skill 发布时声明适用域后，会自动进入匹配角色的目录；没有标签的旧 Skill 和未知域标签不会进入业务角色目录。标准及非业务 preset 保留完整租户目录；未知 `business-*` preset 不暴露 Uouo Work Skills。加载说明正文时会重新检查当前 preset，因此其他角色发现的候选项无法直接加载。这只整理模型上下文：每次能力和 Task 请求仍由 Uouo Work 授权，写操作仍只走既有 Task 流程。当前目录已有供应链 Skill，但没有专用的生产 Skill。

技能提供方会在 Skill 描述和加载后的说明正文中，将当前 Skill 未关联或当前 Session 不可执行的能力引用替换为既有 Uouo Work Task 流程指引。候选项描述会列出当前 Session 租户目录中可直接调用的只读能力 ID，让模型在加载完整说明前就能按当前目录选择。只有当前 Session 可执行且与该 Skill 关联的只读能力可由 Harness 直接调用；其他业务操作沿用 Uouo Work 的 Task 流程。

能力工具从 Host 执行上下文读取调用方 Harness Session ID。账号服务根据该 Session 创建时的租户绑定进行解析；Uouo Work 每次请求都会重新检查当前成员身份、权限、输入 schema 和能力 allowlist。模型必须使用当前 Session 明示的精确 ID。如果推测的 ID 不在该租户目录中，工具会返回有明确状态的 `capability_unavailable` 结果，并只列出当前 Session 可执行的只读能力 ID；模型可以据此加载匹配的 Skill 再试，不会把这次查找当成业务查询结果。

能力工具不能执行写入、外部写入或要求审批的操作。`uouowork_task_handoff` 为日程、会议、消息、群组、工作流、产品、合作伙伴或供应链工作创建幂等草稿 Task。用户明确要求开始或继续后，`uouowork_task_continue` 会把请求发送到 Uouo Work 现有 Agent 规划流程，并由 Host 禁用来源引用、固定 `request_approval`。`uouowork_task_status` 读取当前用户拥有的 Task 摘要。Harness 不能批准计划或绕过 Uouo Work 确认。

新建补货分析时，`uouowork_supply_chain_record_create` 会创建或复用关联到本人 Task 的记录。Uouo Work 会验证 Task 和有效商品变体，并将关联写入规划账本与 Task 历史。该记录仅用于内部分析，不会创建订单或声明库存事实。之后使用 `uouowork_supply_chain_records` 发现安全记录摘要，再将记录 ID 传给 `uouowork_supply_chain_facts`。两种读取都使用 Session 固定租户并要求当前用户所有权。Harness 列表读取跳过旧索引回填，不返回所有者、租户、Task、工作流或执行事件详情。补货事实保留 Uouo Work 的来源、时间、单位、冲突、新鲜度、合成数据、确定性计算和物流异常字段。区分 `source_reports_delay`（来源标记供给延迟）、`expected_date_elapsed`（已确认供给 ETA 已过）和 `expected_date_elapsed_unconfirmed`（未确认供给 ETA 已过）；任何一种都不能单独证明客户 SLA 违约。调拨事实会重新读取两个地点。所有场景只返回当前决策版本对应的审批、交接和最近回执安全摘要，不包含回执备注、证据正文或原始事件。只有当前用户是同租户 Workflow 的参与者时，才返回 Workflow 状态和当前决策是否获批；否则审批状态为 `unknown`。采购事实返回已记录计划和关联的历史来源决策，并注明未重新校验且不含当前库存。证据缺失或冲突时维持等待或阻塞，Harness 不补造库存值。

`uouowork_supply_chain_decision` 会为当前用户拥有的 Task 记录保存或刷新 Uouo Work 确定性补货建议。结果只包含有限计算摘要，并要求用户在 Uouo Work 复核；Harness 不能批准建议或执行连接器动作。

`uouowork_supply_chain_transfer_plan` 使用 Uouo Work 商品映射、实时事实和调拨规则请求两地点确定性提案。它保留缺失或冲突证据，不返回事件历史；用户仍需在 Uouo Work 复核提案。

`uouowork_supply_chain_procurement_plan` 根据最新且事实新鲜的补货决策和 Uouo Work 已保存的供应商选择请求采购建议。用户必须明确确认到货抵扣策略。Uouo Work 会重新核验供应商权限和事实；该工具不创建询价单、采购订单或 ERP 草案。

`uouowork_supply_chain_transfer_execute` 只开放提交和对账。Uouo Work 要求草案已准备、当前决策已获 Workflow 实际审批，然后通过既有授权连接器提交。Harness 不能准备草案或审批流程。结果未知时必须使用原幂等键对账；工具只返回状态，不包含原始事件。

`uouowork_supply_chain_procurement_execute` 通过现有采购执行路由提交已审批请求或对账。Uouo Work 会核验草案已准备、当前决策已获 Workflow 实际审批、来源事实仍有效且连接器已授权。Harness 不能准备草案或审批；结果未知时必须使用原幂等键对账。

`uouowork_supply_chain_receipt_report` 仅在用户说明人工采购或调拨已经完成，并提供外部单号和凭证引用后登记回执。Uouo Work 会重新核验当前已审批决策、人工交接和事实，再将回执置为 `pending_review`。Harness 不执行交易，也不验证凭证；授权复核人仍在 Uouo Work 中继续处理。响应不包含备注和凭证引用。

<a id="understand-the-implementation"></a>
## 查看实现

- [`src/index.ts`](src/index.ts)——租户 skill 提供方和 Harness 工具。
- [`src/skill-presets.ts`](src/skill-presets.ts)——随发行版交付的业务 preset 与 Uouo Work 业务域的映射规则。
- [`src/handoff.ts`](src/handoff.ts)——安全 Task 摘要投影。
- [`../../account/uouowork-account/README.zh.md`](../../account/uouowork-account/README.zh.md)——Uouo 登录、租户绑定与模型服务。
- [Uouo Work Harness API](../../../../uouo.work.chat/docs/deepseek-harness-server-api.md)——租户目录、待复核供应链提案和审批后执行路由。

<a id="further-exploration"></a>
## 延伸阅读

- [Skill 子系统](../../../docs/subsystems/skills.zh.md)——按 Session 隔离的 skill 发现机制。
- [Uouo.Work Harness API](../../../../uouo.work.chat/docs/deepseek-harness-server-api.md)——租户目录、只读执行与需复核的供应链建议。

<a id="model-experience"></a>
## 模型体验

### Uouo.Work 任务交接与续接

#### 模型会看到什么

模型将有界业务域、可选标题和目标发送给 `uouowork_task_handoff`。Uouo Work 会在 Harness Session 固定租户中，为当前认证用户创建幂等的 `draft` Task；交接和状态结果会保留所选业务域，便于 Harness 持续按业务上下文处理任务。用户明确要求开始或继续后，模型会向 `uouowork_task_continue` 发送无来源引用的消息；Host 固定 Agent 模式和 `request_approval`。`uouowork_task_status` 只读取该用户拥有的 Task 元数据，以及最多 5 条脱敏结果/错误摘要和 5 条结构化 ERP 回执；没有摘要和回执时 `activity` 为 `null`。待审批时只返回 `{ status: "pending", scope: "plan" | "action" }`，审批详情和审批操作仍在 Uouo Work。响应不包含审批人、审批请求正文、完整目标、私有消息、工具事件或凭据。

#### Token effect

创建请求会把日程、会议、消息、群组、工作流、产品、合作伙伴或供应链业务目标保存在 Task 中，并返回 Task 编号、标题、状态、时间戳和对应 Uouo Work Task 链接。用户要求开始或继续后，Harness 才发送不附带来源引用的请求给 Uouo Work 现有 Agent；该 Agent 使用已发布的 Skills 和既有权限、确认及审计流程。只读目录查询可直接调用 Harness 能力工具；写操作继续走 Uouo Work Task 流程。消息和群组操作还要求用户在 Uouo Work 明确开启可撤销的委托。状态查询返回服务端权威进度和待审批范围；审核与确认仍在链接指向的 Uouo Work Task 完成。Harness 不能批准计划或确认动作。

#### KV Cache effect

不同 Session 使用稳定的工具 schema；租户 Skill 和能力结果仍由现有提供方分别管理。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- Harness 可以启动或续接 Uouo Work 现有 Agent Task 流程，但不会在 Harness 中显示审批控件或取消正在运行的 Uouo Work Task。Harness Task API 不会收到 Matrix token。只有用户在 Uouo Work 授权页主动同意委托后，Harness Task 才能使用消息与群组操作。Uouo Work 加密保存 token，并绑定 Harness Session 和 tenant；每次 Task 请求都会重查当前 Session、成员关系和 Space 权限。用户可以单独撤销某个 tenant 的委托，或退出登录以删除该 Session 的全部委托。消息和群组写入仍通过 Uouo Work 原有权限、确认与审计流程。Task 状态可返回现有 Agent 记录的结构化 ERP 回执；供应链记录事实工具另行返回有限的审批、交接与回执摘要。请求超时后，用户应先读取 Task 状态再重试。用户通过精确 Task 链接在 Uouo Work 审核计划并确认动作。
- 事实工具会在补货和实时调拨计算之外，完整保留 Uouo Work 已校验的场景、来源、事实、计划、决策新鲜度、审批、交接、回执及是否包含当前库存等字段。回执只投影有限状态与复核信息，不返回备注、证据或原始事件。Workflow 审批状态会对照关联的同租户流程核实，且仅向该流程参与者返回。所有场景的审批、交接和回执都匹配当前决策版本；采购另行返回历史来源补货决策，并明确标示不包含当前库存。Uouo Work 补货投影中已有的物流异常可供 Harness 模型使用；更广泛的计划读取仍需复用现有业务服务构建投影。当前内置 Odoo 供应链事实适配器仅读取已映射的现有库存；需求历史、未到货供给和供应商条款需要经批准的 CSV 导入或其他租户配置的数据源。内置 Odoo 适配器尚未映射供应链调拨与采购的草案、提交和对账操作；这些操作需要显式配置租户连接器。现有 Odoo RFQ 流程与这些供应链连接器操作相互独立。Uouo Work 可以登记已人工完成的动作供复核，但 Harness 不会执行采购或调拨。
- 只读能力 allowlist 覆盖产品与外部伙伴搜索，以及 `business.schedules.search`、`business.partners.search`、`business.workflows.search`、`business.products.search` 和 `calendar.conflicts.read`。日程查询复用 Uouo Work 现有 handler、当前用户可见性过滤、输出 schema 和业务查询审计；日历冲突读取要求当前成员已映射 Odoo 用户，并且只返回该用户日历中的有限忙碌时间段；内部伙伴搜索复用对象授权和安全摘要投影；工作流搜索仅读取当前可见的模板摘要，不会启动流程；内部产品搜索复用租户产品目录 handler。account 适配器只接受已登记的结果字段。会议创建、消息与群组操作、工作流变更及其他供应链动作仍通过租户发布的 Skill 与 Uouo.Work Agent Task 流程处理；Matrix 用户态操作要求用户明确同意，并可撤销委托。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文</summary>

无。

</details>
