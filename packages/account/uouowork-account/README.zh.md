---
description: "仅 Host 使用的 Uouo Work 账号登录、租户选择与租户范围模型调用。"
kind: "package-reference"
---

# @deepseek-ai/dsh-uouowork-account

[English](README.md) | 中文

## 概述

登录 Uouo Work 后，Host 会在重启后恢复租户与模型访问。每个 Platform 授权都按独立的 owner 或 Uouo 用户身份保存在本地凭据提供方；过期或退出只清除对应账号的授权。Web 浏览器登录使用签名的 `uouowork-user` principal；账号状态与并发登录尝试按经验证的用户身份隔离。Desktop 和可信的进程内调用继续使用独立的 Host owner 账号。Remote API 向浏览器提供账号与租户状态，但不会返回凭据。

## 目录

- [使用此包](#use-this-package)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用此包

`waitForSessionCatalogReady()` 会在已保存的账号授权和持久 Session 租户绑定加载完成后返回。Session Controller 会在过滤列表、搜索和控制流结果前等待这项恢复完成。

此服务可加载在 Desktop Host 或组合了 `remote-connection`、`remote-access` 与 `workspace` 的 Web Host 中。Desktop 使用 loopback HTTP 回调。Web 将公告 Web 根地址设为 `callbackBaseUrl`；公开部署必须使用 HTTPS，并在 Uouo Work 的 `HARNESS_WEB_REDIRECT_URIS` 中登记最终生成的精确回调 URI。浏览器回调只从刚完成 OAuth 交换返回的用户 ID 创建签名 principal，请求参数不能指定登录身份。授权、当前租户、模型缓存、待处理请求和登录尝试都按用户分别保存；Remote Session 与 Workspace 授权从该 principal 及其当前租户计算。面向租户的 Remote 调用必须满足由已验证 Uouo 用户和当前 origin、租户派生的授权。全局资源调用还需要租户授权；Session 与 Workspace 调用还需要对所属资源的绑定，列表和 follow 调用会逐项过滤结果。创建 Workspace 只能落在由已验证 Uouo origin、用户 ID 和当前租户共同确定的根目录中。设置、凭据、语音选择与准备任务取消、Schedule 操作，以及目录浏览和子目录创建，均按当前用户与租户解析范围。目录浏览和创建仅限租户专属 Workspace 根目录；系统原生目录选择器、Host 级插件安装和更新、任意 Host 文件访问、终端控制、全局命令执行以及部署级默认模型初始化仍只允许 owner。创建或复用 Session 时，必须有权访问该用户的 Workspace；请求指定已有空白 Session 时，还必须有权访问该用户的 Session。用户 principal 可调用自己的账号 Remote 方法并读取 `models/catalog`；部署级默认模型初始化仍只允许 owner。Desktop 与可信进程内调用继续使用独立的 Host owner 账号。Web 退出登录会通过 account Remote API 撤销 Harness grant，然后导航到 Uouo Work `/login?dsh_logout=1`；Uouo Work 使用自己保存的 Matrix token 调用 `/_matrix/client/v3/logout` 并清除本地会话。服务以 `ctx.uouoAccount` 导出 Cordis 服务；生成的客户端调用使用 `uouoworkAccount` Remote 命名空间。`getSnapshot`、`watch`、`getServiceOrigin`、`startLogin`、`startHostLinkReauthentication`、`cancelLogin`、`listTenants`、`listCapabilities`、`switchTenant`、`getAvatar`、`setAvatar`、`getPreferences`、`setPreferences` 和 `logout` 均不暴露 token 或 PKCE verifier。`getServiceOrigin` 为导航返回经过校验的 Uouo origin。`getAvatar(userId)` 通过经过认证的 Uouo Work Harness API 读取当前 Matrix 头像资料和受大小限制的缩略图。`setAvatar(userId, value)` 上传受大小限制的 PNG、JPEG 或 WebP 图片；服务端解码并将其缩放到最长边不超过 256 像素，再更新 Uouo Work 共用的 Matrix 头像和 `user_profiles.avatarUrl`，并返回规范化后的图片。传入 `null` 会从两处清除头像。账号和 API 失败会以带有操作类型和稳定账号错误码的 `uouowork-account/avatar-failed` Remote 错误返回。服务端从当前 Harness 会话解析 Matrix 用户，Matrix 管理凭据只保留在服务端。本机旧头像覆盖会在读取或更新资料时被忽略并清除，不会继续遮挡 Uouo Work 的共享头像。

`getPreferences(userId)` 和 `setPreferences(userId, value)` 通过 Uouo Work Harness 偏好 API，只读取和更新受支持的 `displayLanguage`、`themeMode` 字段。该 API 会把 Harness bearer 与 Platform bearer 分开认证，并将值保存在 Uouo Work 使用的同一账号偏好区段。Remote 方法不会把 bearer 暴露给 Client。

Desktop 办公模式会在 Host 账号登录后调用 `createOfficeSessionHandoff()`。Uouo Work 会加密保存受委托的 Matrix token，只有在短时 PKCE 票据被消费且 Matrix 用户与设备验证通过后才释放；Remote 调用只返回票据、verifier 和过期时间。

`startLogin(tenantId?)` 返回包含 `redirect_uri`、`state`、`code_challenge`、可选 `tenant_id` 以及可用时的上次登录 `email` 提示的授权 URL，以及精确回调 URI。Verifier 由 Host 持有。授权页通过当前 Uouo 登录会话提交授权，然后把一次性 code 重定向到回调。Host 校验回调 authority、路由路径和 state 后，才使用 `{code, code_verifier, redirect_uri}` 交换授权码。Exchange 会返回该授权码选中的租户；Host 只有在该租户仍属于有效成员关系时才完成登录。

Desktop 将 `callbackBaseUrl` 设置为 loopback 监听地址时，还必须设置 `desktopCallback: true`，这样 Host 才会在显示客户端交接提示前交换授权码。Web 回调页仍返回公告的 Web 根地址。

Desktop 会在系统浏览器中打开规范的 Uouo Work 登录页。本地回调会先交换授权码，再显示带有显式 `dsh://open` 按钮的提示；用户选择 **打开客户端** 后，Desktop 会打开所选 Agent Host。

Host 按账号保存邮箱提示，不保存密码。匿名 Agent 交接不会看到其他账号的邮箱提示。每次授权成功都会先通过凭据提供方写入对应 Platform 授权和脱敏账号快照，再报告登录成功；写入失败时会显示登录失败。Web Agent 交接总是完成当前用户自己的 OAuth 尝试后才签发签名浏览器 Cookie，不会重用 owner 或其他用户保存的授权。在签名浏览器身份下发起账号登录时，OAuth 返回的 Uouo Work 用户必须与浏览器身份一致；不一致时会拒绝登录并撤销新授权。回调只接受与待处理 state 对应的顶层跨站导航，校验精确回调 authority；Host 已保存所选租户，Web 返回页会从地址栏清除一次性 code 和租户选择参数。

Web Agent 模式通过匿名 `/uouo/oauth/start` 路由进入，并携带 `dsh_client=1` 与 `dsh_surface=web`；该路由会在 Harness 页面渲染前启动 PKCE 授权，并在回调中保留所请求的租户。same-site 和 cross-site 顶层导航必须带有效启动参数；如请求包含 `Origin`，其值必须与配置的 Uouo origin 一致。

租户列表会返回每个有效成员关系的企业名称、租户 slug 和当前用户的成员角色。Host 类型将 slug 与角色标记为可选，以兼容尚未返回这些字段的旧版 Platform 响应。

`listCapabilities()` 返回当前租户的能力与技能元数据。技能条目包含已存储的 `instructions`；当且仅当正文非空时，`instructionsAvailable` 才为 true。没有存储正文的映射返回空字符串和 `false`。可选的 `businessDomains` 携带 Uouo Work 服务端声明的适用业务域，供 Harness 筛选角色目录；旧记录可以省略此字段，未知标签会保留以兼容未来版本。Plugin 条目可附带依赖、权限和风险元数据。

`switchTenant(tenantId)` 只接受 `listTenants` 已返回的有效成员关系，并将它设为新 Session 以及同一账号拥有、尚无对话事件的顶层 Session 使用的租户。选择了 Uouo 账号和租户时，Session 创建处理器会在返回新顶层 Session 前，把它持久绑定到调用账号类型、Uouo 用户 ID、origin 和租户；子 Session 只继承父 Session 的绑定。未选择 Uouo 账号或租户时，Host owner 仍可创建会话，该会话保持 Host 所有且不绑定租户。顶层 Session 记录首个对话事件后，后续切租户不会改变其租户。历史缺失绑定的 Session 会继续保持未绑定；属于其他账号、origin 或用户的绑定不会迁移到当前账号。仅当前 owner 可因租户成员关系失效而重绑自己的 Session；同一 owner 的未开始顶层 Session 会跟随其所选租户。绑定保存在 `uouo_session_tenant` storage domain 中，与 Session 事件和 bearer 存储分开。重新登录只恢复已有绑定，不改变其 owner。

Harness Session 列表和内容搜索只显示具有当前账号、Uouo origin 与所选租户持久绑定的 Session。没有持久绑定的历史 Session 会保持隐藏；属于其他账号的历史绑定不会赋给当前用户。新建的 Uouo 用户 Session 会在创建调用返回前显式绑定用户和租户。Host owner 的 Uouo 账号和租户已选中时会绑定；否则该会话保持 Host 所有且不绑定租户。切换租户会替换 Client 列表目录，清除上一租户遗留的行。

账号和租户范围的 Host 注册表由 Uouo Work 保存，只暴露端点名称、origin 和类型。Host 类型只有云端和桌面端；Web 与 Desktop 是客户端平台。每个客户端默认使用当前 Host，直到用户选择已关联 Host；首次使用不需要登记。已关联 Host 列表在客户端之间共用，但每个客户端分别保存自己的选择。导航到已关联 Host 后会读取该 Host 自己的 Workspace 和 Session 历史；切换 Host 不会复制或合并本机数据。Web 客户端可以选择可访问的桌面端 Host，读取它的 Workspace 和 Session 历史，并在该 Host 上执行电脑操作。Loopback Host 只能由其所属 Desktop 打开；其他设备需要可访问的 Host 地址。

`listHostConnections`、`renameHostConnection`、`createHostLinkChallenge`、`completeHostLinkChallenge`、`selectHostConnection` 和 `unlinkHostConnection` 都要求已登录账号和指定租户的有效成员身份。认证挑战五分钟后失效，数据库只保存 token 摘要，并且只能由相同账号和租户消费一次。候选 Host 消费挑战前，`startHostLinkReauthentication(tenantId)` 会打开 Uouo Work 密码验证页，只有账号凭据验证通过后才签发新的 Harness 会话。完成挑战时还会校验该会话签发时间晚于挑战创建时间，因此已有会话不能直接登记 Host。Desktop 会在系统浏览器中打开候选 Host，主窗口保持在设备连接列表；登记成功后不会自动选中或跳转到新 Host。新连接只能通过消费认证挑战登记；`renameHostConnection` 只更新已有地址的显示名称，解除关联不会删除 Host 数据。服务端校验 Host origin，并将每条注册记录限制在该账号和租户下。`selectHostConnection` 将所选关联 Host 保存到账号目录，供多个客户端共用。某客户端上尚未关联的当前 Host 仍是本机的隐式目标；在该客户端选择它会建立本机覆盖，另一客户端修改账号选择后覆盖会失效。

`getTenantForSession(sessionId)`、`listCapabilitiesForSession(sessionId)`、`listModels(signal?)`、`listModelsForSession(sessionId, signal?)`、`listModelsForSelection(sessionId, signal?)`、`bindSessionForModelSelection(sessionId, modelId)`、`completeForSession(sessionId, modelId, request, attribution, signal?)`、`invokeCapabilityForSession(sessionId, capabilityId, input, signal?)`、`handoffTaskForSession(sessionId, input, signal?)`、`getTaskForSession(sessionId, taskId, signal?)`、`createSupplyChainRecordForSession(sessionId, taskId, input, signal?)`、`listSupplyChainRecordsForSession(sessionId, taskId, signal?)`、`getSupplyChainFactsForSession(sessionId, taskId, recordId, signal?)`、`proposeSupplyChainDecisionForSession(sessionId, taskId, recordId, reason?, signal?)`、`planSupplyChainTransferForSession(sessionId, taskId, input, requestId, signal?)`、`executeSupplyChainTransferForSession(sessionId, taskId, recordId, input, requestId, signal?)`、`planSupplyChainProcurementForSession(sessionId, taskId, input, requestId, signal?)` 和 `sendTaskMessageForSession(sessionId, input, signal?) 是 Host 专用消费方法。当前租户目录用于租户选择。模型选择器对存活或历史 Session（包括当前未存活的 Session）读取其租户最新目录；尚无对话事件的顶层 Session 跟随当前租户，已有对话事件的 Session 和有效历史绑定保留原租户。缺失历史绑定或属于其他账号的绑定会被拒绝；仅同 owner 的无效租户绑定可按活动租户规则重绑。推理、技能和能力执行使用解析后的 Session 租户，并只向已配置的 Uouo origin 发送 bearer。直接能力执行放行只读产品、Odoo 搜索、平台日程查询和日历冲突读取，前提是租户目录将其标记为可执行且无需确认。日历冲突读取要求当前租户成员处于有效状态并映射到正数 Odoo 用户 ID，最多只返回 500 个忙碌时间段。日程和日历结果使用专用类型适配器，只包含已登记的摘要字段。`createSupplyChainRecordForSession` 会在 Uouo Work 验证 Task 所有权和有效商品变体后，创建或复用幂等补货记录。供应链读取使用 Session 固定租户，只返回当前用户拥有 Task 关联的记录摘要，不含所有者、租户、Task 或工作流/事件详情。事实结果保留 Uouo Work 的来源证据与确定性计算，包括缺失、过期、冲突和合成数据状态。Harness Task 消息使用现有 Agent Task 端点，由 Host 禁用来源引用并固定 `request_approval`；计划审核和动作确认仍在 Uouo Work 中完成。Task 状态摘要会返回待审批范围（`plan` 或 `action`），不包含审批正文或审批人身份。如果消息已被服务端接收但响应丢失，调用方应先读取 Task 状态再重试。Vision 模型的图片以 data URL 序列化；适配器映射文本、system/developer 消息、工具、工具调用、温度、输出上限与推理档位。

模型目录会省略未设置的可选元数据。每百万 token 价格保留为十进制字符串，避免丢失租户配置的精度。

<a id="host-connection-types"></a>
### Host 连接类型

`UouoHostConnection` 包含账号和租户范围内的 Host ID、可修改的显示名称、origin、类型和更新时间。`kind` 只有 `cloud` 或 `desktop`；Web 与 Desktop 客户端平台不会形成新的 Host 类型。

`UouoHostDirectory` 包含租户已关联 Host 列表和当前选择的 Host ID。`UouoHostLinkChallenge` 包含一次性 token 与过期时间，不包含账号凭据。

<a id="supply-chain-result-types"></a>
### 供应链结果类型

`UouoSupplyChainFacts` 标明记录场景和来源，并标记是否使用合成数据。补货返回库存事实与计算；调拨返回两处库位的当前事实、确定性计算和 `evaluatedAt`；采购返回已记录的计划及其来源决策，不代表当前库存。审批、交接与回执仅包含当前决策版本的有限摘要；当前用户无权查看同租户 Workflow 时，审批状态为 `unknown`。`decisionFreshness` 表示已记录决策是否仍与当前事实匹配；只有响应能够确定该信息时才会返回 `currentInventoryIncluded`。嵌套业务载荷仍是由对应 Uouo 服务定义的 JSON 对象。

`UouoSupplyChainRecordSummary` 返回记录编号、场景、标题、SKU 与产品目录编号、站点和位置、合成数据标记、来源引用及时间戳。account 服务仅返回关联到当前登录用户所拥有 Task 的记录摘要；不会返回所有者、tenant、Task、流程或执行事件详情。

`proposeSupplyChainDecisionForSession(sessionId, taskId, recordId, reason?, signal?)` 请求 Uouo Work 为该用户拥有的 Task 记录保存或刷新确定性补货建议。它只返回标记为待复核的有限计算摘要，不能批准决策或执行连接器动作。

`planSupplyChainTransferForSession(sessionId, taskId, input, requestId, signal?)` 请求 Uouo Work 校验租户商品并读取两个库位，再记录确定性调拨建议。稳定请求编号用于安全重试；结果包含两地点安全事实和待复核决策摘要，不包含审批或连接器执行操作。

`executeSupplyChainTransferForSession(sessionId, taskId, recordId, input, requestId, signal?)` 仅向 Uouo Work 现有调拨执行路由发送 `submit` 或 `reconcile`。Platform 会在提交前核验关联 Workflow 的实际审批、当前事实和已准备草案。未知结果必须使用返回的原幂等键对账；方法只返回有限状态摘要，不返回规划事件。

`executeSupplyChainProcurementForSession(sessionId, taskId, recordId, input, requestId, signal?)` 通过 Uouo Work 现有采购执行路由提交已审批请求或对账。Uouo Work 核验已准备草案、当前决策审批和授权连接器；Harness 不能准备草案或审批。响应仅包含有限状态。

`reportSupplyChainExecutionReceiptForSession(sessionId, taskId, recordId, input, requestId, signal?)` 登记用户确认已完成的人工操作。Uouo Work 会重新核验当前审批、交接和事实，再创建待复核回执。响应不包含用户备注和凭证引用；此方法不会执行所报告的交易。

`planSupplyChainProcurementForSession(sessionId, taskId, input, requestId, signal?)` 请求 Uouo Work 根据当前补货决策和已保存的供应商选择生成待复核采购建议。Uouo Work 会重新核验事实和供应商权限；结果只含安全摘要，不创建询价单、采购订单或 ERP 草案。

Host 会在 `modelCatalogCacheTtlMs` 配置的时间内跨 Session 复用每个租户成功加载的模型目录（默认 30 秒，最多 5 分钟；设为 0 可关闭缓存）。并发的无取消信号读取会共用一次请求。Platform 返回 HTTP 429 时会报告 `UOUO_RATE_LIMITED`；如果 Uouo Work 提供 `Retry-After`，Host 会在等待时间内阻止该租户再次请求模型目录，并显示剩余等待时间。这样可避免重复读取 Session 模型目录耗尽每用户限额；模型配置的更新会在缓存时间后生效。

`logout()` 会先清除账号、内存租户绑定和在途模型调用，删除已保存授权，然后尝试向服务端撤销会话。持久 Session 绑定会保留原 owner，不会转移给当前登录账号。如果服务端无法确认，会返回 `revocation: 'unconfirmed'`；本地退出仍然生效。API 返回 401 会让对应会话过期、删除已保存授权并中止其请求。绑定写入失败时，该 Session 的调用会失败。模型目录返回 HTTP 503 时，如果响应包含有效的 Platform 错误码，Host 会一并显示，以区分租户访问校验失败和模型池失败；不会改用本地模型列表。`uouoOrigin` 默认值为生产环境地址 `https://app.uouo.work`；未打包的 Desktop 开发 Host 默认使用 `https://dev.uouo.work`。`apiPathPrefix` 在未打包的 Desktop 开发 Host 中默认为 `/platform-api`，其他情况默认为空字符串；它只为 Platform API 请求添加路径前缀，Desktop 授权页仍从配置的 origin 根路径打开。Uouo Work 部署将 Platform 路由发布在 `/platform-api` 时，将此项设为 `/platform-api`。Web bundle 会按环境选择开发或生产地址并设置这些值，部署时可在 profile patch 中覆盖。只有启用 `allowLoopbackHttp` 时才允许 loopback HTTP。`requestTimeoutMs` 默认 30 秒。

## 模型体验

### 租户模型请求

#### 模型看到的内容

适配器会把组装后的 `messages` 数组和当前工具声明发送给所选 Uouo 租户模型。它不会把账号或租户标识添加到模型可见文本中。仅当所选模型声明支持视觉输入时才发送图片；文件仍以现有只读文件工具引用的方式提供。

#### Token 影响

适配器把目录中的上下文与输出上限映射为模型元数据。Token 分词与用量报告由提供方负责；已报告的输入和输出用量会写入 Session 的终止模型用量事件。

#### KV Cache 影响

适配器不会添加缓存专用的 prompt 前缀。提供方侧缓存取决于所选租户模型及其服务配置。

## 已知限制与后续工作

- Platform 授权通过配置的凭据提供方保存，并在未过期时恢复；授权过期或被服务端撤销后，需要重新授权 Uouo Work。默认本地提供方只允许当前 OS 用户读取凭据文件，同一用户的进程共享访问权限。Session 绑定独立于 Session 事件持久化并保留原 owner；此包拒绝跨账号访问 Session 与 Workspace。每用户 workspace 路径、设置和文件授权由对应 Host 服务负责。
- Web 公开部署登录需要在 Uouo Work 的 `HARNESS_WEB_REDIRECT_URIS` 配置中精确登记 HTTPS 回调 URI。每个浏览器登录都会获取独立签名的用户 principal 与账号授权；Host-owner 授权和 Desktop 流程保持独立。
- Desktop 负责本地回调 Host、办公 WebContentsView、共享持久 partition、deep link 处理，以及打开或关闭视图的 IPC。固定的顶部操作会先通过 allowlist 校验，再由 Desktop 写入办公页面 URL。OAuth 登录使用系统浏览器；本地回调会在 Host 完成授权码交换后提供 Desktop deep link。
- 完成端点返回单次完整响应，而非 token 流。请求完成后，适配器才将完整文本与工具调用转成 Harness 分片。
- Session 模型 ID 与租户默认模型别名按 Session 固定绑定的租户解析。切换当前租户只影响新 Session 的绑定；服务端会校验每个所选模型是否属于该租户。
- 本地退出后，服务端撤销属于尽力而为。请求失败会报告未确认，不会恢复 bearer。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
