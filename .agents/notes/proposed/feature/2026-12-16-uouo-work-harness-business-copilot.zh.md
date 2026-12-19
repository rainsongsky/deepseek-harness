# Agent Note: Uouo.Work 与 DeepSeek Harness 业务 Copilot

Status: proposed

[English](2026-12-16-uouo-work-harness-business-copilot.md) | 中文

## Problem

Uouo.Work 已包含租户范围内的业务能力、已发布 Skill、业务工作流、ERP 连接器和内置 Agent 任务生命周期。DeepSeek Harness 已作为另一种 Agent 工作台接入，并能读取 Uouo.Work 租户模型、Skill 和能力目录。产品问题是如何使用 Harness 更强的 Agent 运行能力处理业务，同时继承 Uouo.Work 现有业务操作与治理。

当前桥接已超出最初的只读集成。Harness Connector 加载租户 Skill 正文、开放服务端批准的直接读取能力、跨八个业务域创建和继续 Uouo.Work Task、读取任务/计划/运行状态及结构化结果，可创建任务关联的补货分析记录，并提供供应链计划、已审批执行、对账和人工执行回执上报。Uouo.Work 拥有已认证的任务生命周期，并继续作为审批、外部副作用和证据审核的权威。Harness 看得到某个 Skill，仍不代表该 Skill 所列的每项 Capability 都获得授权。

用户要求的产品范围包括 Uouo.Work 的日程、会议、消息、群组、工作流、产品和合作伙伴资料，包括客户、供应商等。供应链 Copilot 是这个范围内的一个首期场景。方案需要保留既有业务接入，并找出内置 Agent 与 Harness 之间的代码缺口，而不是建议为每个业务系统重新开发连接器。

本分析依据当前 `uouo.work.chat` 工作树和 Harness 源码树。Uouo.Work 检出目录包含与本分析无关的未提交改动；本文描述的是所检查的文件状态，不代表生产版本。关键参考包括 `uouo.work.chat` 中的 `docs/product-plan-uouowork-deepseek-harness-integration-2026-12-14.md`、`docs/agent-skill-capability-matrix-2026-12-04.md`、`docs/agent-harness-runtime.md`、`docs/product-plan-supply-chain-copilot-2026-12.md`、`server/domain/agentContentCatalog.ts`、`server/domain/agentCapabilityRegistry.ts`、`server/routes/harnessCapabilityRoutes.ts` 和 `server/platform/supplyChainReadService.ts`。

## Proposal

将 DeepSeek Harness 定位为 Agent 运行时和工作台，将 Uouo.Work 定位为业务能力与交易权威系统。Harness 负责自然语言交互、更强的规划、任务连续性、可选的角色委派和结果呈现。Uouo.Work 继续负责租户身份、业务记录、Capability 授权、现有连接器映射、确认、工作流状态、外部写入、审计和业务结果验证。

扩展现有 Uouo.Work Harness Connector，使它能继承现有已发布 Skill，并将业务执行路由到既有 Uouo.Work Capability 和 Task/Plan/Run/Step 处理器。不得在 Harness 中另建日程、消息、群组、合作伙伴、产品、工作流、采购或 ERP 连接器。当前 Harness API 支持的简单查询可继续使用轻量只读调用。写操作和多步骤业务动作必须进入 Uouo.Work 现有的确认与执行生命周期，再把任务/Run 引用、进度、审批请求和已验证回执返回 Harness。

完整业务范围是必需的：日程、会议、消息、群组、工作流、产品，以及客户、供应商和其他伙伴类型的资料。交付可按验证与写权限开放顺序分阶段进行，但每个业务域都必须进入能力盘点和集成设计。

### 代码现状

| 领域 | Uouo.Work 已有路径 | 当前 Harness 集成 | 产品含义 |
|---|---|---|---|
| 身份与租户 | Harness 授权、会话、租户校验和租户模型 API | `uouowork-account` 将每个 Harness 会话绑定到 Uouo.Work 租户 | 沿用这套集成和租户绑定；不另建登录或租户目录 |
| Skill 与 Expert 目录 | 已发布的平台/租户 Skill 与 Expert，带版本化指令和 Capability ID | Connector 动态加载租户已发布的 Skill 正文；直接能力指引只纳入可执行只读项 | 复用 Uouo.Work Skill 作为流程知识；仅当 Skill 关联了可执行操作时才宣称可用 |
| 日程与会议 | `business.schedules.search`、日程创建/更新/取消、视频会议创建；支持将日程类型设为会议 | 可通过业务域 Task 转交；仅服务端白名单读取能力可在 Harness 直接执行 | 写操作及更完整的日程/会议流程路由到 Uouo.Work 现有 Agent 生命周期；启用场景前逐项验证 Skill 操作路径 |
| 消息与群组 | 读取选定/近期房间上下文；搜索、发送、群发、编辑、撤回；带治理地列出/查看/创建/更新群组和管理成员 | 可通过业务域 Task 转交；未开放通用直接执行 | 保留房间成员校验、任务房间授权、收件人确认和现有 Matrix 执行路径 |
| 工作流 | 搜索/起草/更新/归档模板，流程启动/挂接、人工审批和实例状态 | Harness 可继续已转交 Task 并读取任务/计划/运行摘要；审批动作仍在 Uouo.Work 中完成 | 复用现有 WorkflowInstance 与审批状态；审批权威留在 Uouo.Work，并向 Harness 暴露当前状态 |
| 产品与伙伴 | 租户产品/伙伴搜索、创建/更新/归档、供应商关系及有范围的目录 | Harness 直接执行目前只支持少量产品/ERP 搜索白名单；其他工作可通过业务域 Task 转交 | 复用 Uouo.Work 目录和对象授权；不把伙伴/产品表复制到 Harness |
| ERP 与采购 | 固定 Odoo Capability 映射、Odoo 读写路径、内部 RFQ/报价审批和对账 | Harness 目录可以显示连接器操作，但只有白名单只读能力可直接执行 | 复用固定连接器映射与审批流程；不暴露任意 Odoo 模型或操作 |
| 供应链 | 供应链 Connector 合同、Odoo 库存适配器、映射 CSV 适配器、补货规则、事实与冲突处理、采购 RFQ 流程 | Harness 可创建任务关联的补货分析记录，读取任务关联记录和事实，记录补货/调拨/采购建议，请求符合条件的已审批执行或对账，并上报用户已完成的人工操作供 Uouo.Work 审核 | 组合现有供应链服务和连接器路径；声称生产端到端结果前验证真实租户数据覆盖 |

Uouo.Work 平台目录已经包含广义 Business Skill，以及消息、群组、会议、成员、部门、伙伴、产品、日程、工作流和自动化等对象 Skill，另有 Odoo Skill。这些是流程和能力说明，不是独立自主 Agent。应保留它们现有的版本、租户发布、权限和校验行为。

### 目标架构

```text
User
  -> DeepSeek Harness Agent (conversation, planning, role preset, optional delegation)
  -> Uouo.Work Harness connector (session-bound catalog, read calls, task/action handoff)
  -> Uouo.Work business API and existing Agent Task / Plan / Run / Step
  -> Capability Registry / Dispatcher / existing business services and connectors
  -> WorkflowInstance / approval / external system receipt
  -> verified status and evidence returned to Harness
```

Harness 使用已绑定租户和操作者的现有 Harness 会话调用 Uouo.Work。Uouo.Work 在每次操作时重新校验租户成员关系、业务权限、对象范围、Skill/Capability 版本、输入 Schema、确认、幂等、连接器白名单。Harness 不接触数据库、Matrix 凭据或原始 ERP 凭据。

仅当现有 API 无法表达所需操作时，才给 Harness Connector 增加一个业务任务转交能力。它接收用户目标和有界的已选对象/操作，然后通过现有服务创建或继续 Uouo.Work Agent Task。Uouo.Work 仍拥有业务副作用的 Plan/Run/Step 执行。转交结果返回稳定任务引用和状态；Harness 可查询或恢复该任务，并向用户呈现审批请求和已验证结果。不要增加第二个工作流引擎，也不要在 Harness Session 里复制业务状态。

简单且已支持的查询继续使用现有只读工具。逐步扩大直接读取范围时，必须使用服务端白名单及相同的授权/审计辅助逻辑。不得将通用工具扩大为直接写入。需要多个依赖动作的业务流程应使用 Uouo.Work 现有执行路径，而不是让模型串接原始连接器调用。

### Agent、Skill 与 Copilot 组合

使用 Harness Agent 预设表达有稳定差异的角色，例如供应链 Copilot、销售 Copilot、生产 Copilot 和通用业务运营 Copilot；这些角色可以有不同指引、Skill 选择和工具白名单。它们共用同一个 Uouo.Work Connector 和业务权威服务。角色名称本身不授予数据权限，授权仍按用户、租户、对象和操作逐项判断。

继承现有 Uouo.Work Skill，不要复制或改写。流程步骤、必填字段、例外规则和业务术语留在有版本的 Uouo.Work Skill。Harness 预设只补充角色层的规划风格和任务协调指引。每个被选 Skill 都必须进行明确的依赖检查，说明哪些关联 Capability 可直接执行、哪些必须转交 Uouo.Work Agent 执行。

仅在分析任务相互独立时才使用 Harness 子 Agent，例如分别收集产品、供应商和物流证据。所有业务写入和审批都走父任务的 Uouo.Work 授权路径。分析子 Agent 不能获得更广的租户权限，也不能自行提交采购、发送消息或启动工作流。

### 供应链 Copilot 是一个业务场景

供应链 Copilot 应呈现为组合式业务工作区或角色，而不是一个新的 ERP 接入。AgentNine 截图可作为产品组织方式的参考：任务入口、业务域导航、企业知识和经营工作台。截图支持我们考虑按业务域组织入口，但不能证明 Uouo.Work 的技术能力或业务结果。

该场景可组合 Uouo.Work 已有的产品/伙伴记录、供应商关系、消息与群组、会议/日程、工作流、Odoo 连接器操作以及供应链事实/规则。一个代表性任务是：评估补货风险，引用每条来源与观测时间，识别缺失或冲突事实，给出建议，准备现有采购/RFQ 流程，完成必要审批，并报告真实外部回执与后续状态。

确定性的补货计算和事实对账留在 Uouo.Work 领域服务。Harness 负责理解用户意图、询问缺失条件、选择相关 Skill、协调独立只读分析、解释不同方案，并引导用户完成既有审批和结果闭环。它不能编造需求量、在途库存、交期、最小起订量、供应商报价或采购单完成状态。

### 已核实的缺口

| 缺口 | 代码依据 | 所需产品工作 |
|---|---|---|
| Harness 不能统一执行所有 Skill 中的业务动作 | Harness 加载租户 Skill，开放服务端批准的四种直接只读能力，并把业务目标交接到 Uouo.Work Task；Skill 元数据本身不授权执行 | 直接执行继续按 Capability 逐项授权；其他动作经现有 Uouo.Work Task/Plan/Run/Step 路径 |
| Harness 任务生命周期投影不完整 | Connector 可跨八个业务域创建草稿 Task、按用户明确请求继续任务，并读取 Task/Plan/Run 摘要及结构化结果和 ERP 回执；通用任务状态会安全返回待审批范围（`plan` 或 `action`），不包含请求详情或审批人 | 保持 Uouo.Work 审批与动作确认权威；验证待审批/已批准/运行中/成功/失败/未知状态，并确保重连后任务身份稳定；将用户链接到 Uouo.Work 权威审批请求 |
| Agent 与 Expert 产品概念不一致 | Uouo.Work Expert 目录项是指令/能力组合，不是自主并发 Agent；内置子 Agent 委派有限且只读 | 用 Harness 预设/子 Agent 增强编排；保留 Uouo.Work Expert/Skill 作为领域指引，不假定它们实现远程 Agent 协议 |
| 供应链事实不完整 | Harness 可创建任务关联的补货分析记录，并读取补货/调拨/采购事实与建议；真实系统的需求、在途供给和供应商条款覆盖尚未证实 | 复用获批的 Uouo.Work 数据源适配器与规则；关键事实缺失、过期、属于演示数据或冲突时阻止不安全建议 |
| 采购动作桥接 | 审批和草案准备经核验后，Harness 可通过 Uouo.Work 请求符合条件的采购提交或对账；人工回执上报会创建待审核证据 | 使用租户真实数据验证 RFQ、供应商、报价、币种/单位、决策版本、审批、外部响应和读回；不新建并行采购生命周期 |
| 端到端结果投影 | Uouo.Work 拥有任务/Run、工作流、ERP 回执和人工证据审核；Harness 读取受限任务摘要及结构化结果/回执 | 跨刷新/重连验证权威状态和回执投影；审批与证据审核链接回 Uouo.Work；区分待审核、已核验、已拒绝、失败和未知 |

当前供应链工作已包含领域 Connector 合同、Odoo 库存只读适配器、映射 CSV 适配器、补货规则、冲突检测，以及部分 Task/Workflow 关联。部分 CSV 和多源路径仍属于配置/演示层，并非生产租户集成。方案应补齐这些能力并接到 Harness，而不是用另一个 Agent 包替代供应链工作。

### 交付顺序

| 阶段 | 交付 | 验收证据 |
|---|---|---|
| 0. 继承与盘点 | 盘点所有已发布 Skill/Capability、现有执行路径、确认策略和负责人，覆盖全部目标业务域 | 形成可追踪矩阵，区分可直接执行、任务转交、不支持和不适用；Skill 文本不被当作授权 |
| 1. 业务任务桥接 | Harness 可将有范围的业务目标转交现有 Uouo.Work Task/Plan/Run/Step，并显示其任务引用和状态 | 一个跨域只读任务和一个需确认操作通过既有 Uouo.Work Handler 完成；权限拒绝在执行前停止 |
| 2. 生命周期与证据 | 将审批请求、暂停/恢复、取消、回执和未知结果返回 Harness | 刷新/重连后任务身份不变；审批绑定准确操作和版本；外部未知结果先对账再重试 |
| 3. 供应链 Copilot 试点 | 通过 Harness 角色预设组合现有产品、供应商、库存、计划、工作流和采购能力 | 在获批租户中产出带来源的建议；缺失/冲突事实会阻止不安全数量；获批操作走既有 RFQ/ERP 路径并读回状态 |
| 4. 销售与生产角色 | 使用相同 Connector 和生命周期桥接，搭配角色专属 Skill 与权限 | 角色切换不产生重复业务 API；每个目标业务域均有验证路径或可见限制 |
| 5. 运营上线 | 按需增加业务域工作台视图、使用效果指标及管理员策略界面 | 管理员可按租户查看启用的 Skill/Capability 版本、负责人、授权、任务结果、审批与故障 |

全部七个业务域都必须从阶段 0 纳入能力地图。阶段顺序只安排端到端案例验证和写权限开放，不会把这些业务域排除在产品范围之外。

### 前置条件与治理

- Uouo.Work 服务 API 必须提供受支持的业务 Task 创建/继续方式，并可读取其 Run、审批状态和回执状态，且不能绕过现有授权。Harness 通用状态响应提供任务/计划/运行状态、安全的待审批范围摘要和 Task 链接，不投影审批请求正文或审批人身份。
- 用户和租户身份必须从已认证的 Harness 会话派生；客户端和模型不能通过提交操作者、租户、房间、连接器凭据或不受限对象 ID 来取得权限。
- 每项桥接操作都需要服务端拥有的 Capability 描述、权限、对象范围、副作用类型、确认规则、版本检查、幂等行为、审计记录和结果验证器。
- 对受保护写入，除非已明确实现并端到端审计了等效可信审批界面，现有 Uouo.Work 确认界面仍是权威流程。
- 租户发布的 Skill 需要负责人、版本固定、Capability 依赖、停用状态，以及对活跃 Harness 会话安全的更新行为。
- 生产供应链使用需要客户批准的数据源、SKU/站点/仓库和计量单位映射、需求/在途/交期/MOQ 覆盖、数据新鲜度规则和冲突裁决负责人。
- 客户需定义数据保留、驻留、保密等级、授权角色、审批阈值、速率限制、运维支持和回滚/停用流程。

### 衡量指标

衡量端到端业务结果，而非模型轮次：从请求到已核验业务结果的时间、带来源且事实新鲜的建议占比、缺数阻断准确率、用户修改/审批比例、操作成功与读回率、重复副作用率、未解决的未知结果和节省的人工作业时间。先和客户建立基线，再设数值目标。

## Alternatives considered

**把每个 Uouo.Work 业务集成都重建为 Harness MCP 工具。** 这会重复 Capability Schema、权限、工作流、连接器和维护成本。若 Harness MCP 端点能复用同一授权与确认路径，可用作现有 Uouo.Work 业务权威的传输方式；不要为同一个业务操作再实现一遍。

**让 Harness 保持只读，所有操作都要求用户切回内置 Agent。** 这种方式安全，但会打断 Copilot 任务体验，也无法让 Harness Agent 延续计划。应通过有范围的任务转交，让操作继续由既有 Uouo.Work Task/Run 服务执行，并把审批和结果返回 Harness。

**允许 Harness 直接执行每个 Skill 中列出的 Capability。** Skill 指令和目录元数据不授予执行权。让模型直接调用全部写 Handler 会绕过 Uouo.Work 计划、审批和结果生命周期。受保护操作应通过既有业务任务执行器。

**用新编排框架替代现有 Harness 集成或 Uouo.Work 业务引擎。** 两侧都已有可复用的运行时与业务能力。只补缺少的任务生命周期适配器、强类型结果投影和经验证的场景数据缺口。

## Acceptance criteria

- 产品方案将日程、会议、消息、群组、工作流、产品及客户/供应商/伙伴资料作为 Uouo.Work 同一必需接入范围。
- 方案把 Uouo.Work 现有 Skill、Capability、Task/Plan/Run/Step、审批、连接器和供应链模块定义为继承资产，而非重建对象。
- Harness 角色预设提升 Agent 规划与协调能力，同时 Uouo.Work 仍是业务访问与副作用的权威。
- 从 Harness 发起的受保护业务操作经现有 Uouo.Work 确认和 Run 路径执行，权威结果返回同一个 Harness 任务。
- 供应链 Copilot 能产出可追溯建议并使用现有受控采购路径；业务事实缺失时不能编造数量或成功状态。
- 不支持、未授权、过期、失败或未知的能力会明确呈现，不能仅凭模型叙述显示完成。

## Risks

当前 Uouo.Work Harness 桥接没有开放内部业务 Capability 运行时的完整范围。任务转交和状态投影仍是所需产品工作；本方案不声称 Harness 已可执行写操作。

当前 Odoo 供应链适配器尚不能证明真实客户数据完整覆盖需求、在途供给、供应商条款或所有库存单位。更强的 Harness 模型无法弥补不可用或不可信的事实。

如果 Harness 和 Uouo.Work 同时拥有业务执行状态，两边的任务记录可能分叉。应保留 Harness Session 作为 Agent 对话记录，Uouo.Work Task/Run/Workflow/ERP 作为业务执行记录的权威，并用稳定引用和幂等键关联。

丰富的 Skill 文本可能诱导模型尝试调用未开放操作。运行时必须以服务端可执行目录和逐次授权为准，不能只依赖指令文本。
