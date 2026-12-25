# 账号服务

[English](account.md) | 中文

[dsh-deepseek-account](../../packages/account/deepseek-account) 的账号服务通过系统浏览器完成登录，把得到的授权作为[凭据 seam](credentials.zh.md) 的一条凭据记录保存，并向 Host 消费方释放按请求的账号凭据。消费方只说明一次请求的目标地址并取得该请求所携带的请求头；它们既不读取已存 token，也不选择其请求头，也不决定哪个来源可以接收它。客户端通过不携带凭据的 `account` Remote 命名空间观察账号状态。

来源：[`packages/account/deepseek-account/src/index.ts`](../../packages/account/deepseek-account/src/index.ts)

## Uouo Work 账号

Desktop 和 Web 组合把 [`UouoWorkAccount`](../../packages/account/uouowork-account/src/index.ts) 挂载为 `ctx.uouoAccount`，并通过 `uouoworkAccount` Remote 命名空间替代旧 DeepSeek 账号服务。Web 使用 Host owner 身份，因此该 Web Host 的账号和租户由所有浏览器共享；此组合不提供按浏览器隔离的 Session。两个账号服务使用不同命名空间，因此其他 Profile 仍可保留旧服务。

Host 创建一次性 PKCE 请求，并在精确回调中接收授权码：Desktop 使用 loopback URL；Web 使用公告 Web URL，且必须在 Uouo Work 的 `HARNESS_WEB_REDIRECT_URIS` 白名单中精确登记 HTTPS 回调 URI。随后 Host 与 Uouo Work 交换授权码，将当前 Platform bearer 保存在 Host 内存中，并且只在账号快照中暴露用户与当前租户。bearer 会按 Uouo origin 分别保存在 DSH 凭据库中，在未过期时恢复，并于退出、过期或 Platform 返回 401 时删除。PKCE verifier 不会进入 renderer 状态、凭据库或 Session 内容。Uouo Work 启动 Web Agent 模式时，Remote 会检测 `dsh_client=1&dsh_surface=web` 启动查询，并在展示未认证 Host 页面前重定向到 Uouo 授权路由。回调校验 PKCE state 与 Uouo 身份后，Remote 签发 owner cookie，浏览器再返回公告的 Agent URL；Host 已登录时要求身份相同。

Host 只在 `uouo_login_hint` 中保存最近一次成功登录的邮箱，并在下次授权 URL 中以 `email` 参数传给 Uouo Work 登录页，使其在统一退出清理浏览器存储后仍能预填邮箱。该偏好不包含密码或 bearer 凭据。

`getAvatar(userId)` 通过经过认证的 Uouo Work Harness API 读取当前 Matrix 头像，并返回有大小上限的缩略图 data URL。`setAvatar(userId, value)` 上传或清除共用的 Matrix 头像，并更新 Uouo Work 的 `user_profiles.avatarUrl` 缓存。服务端从当前 Harness 会话推导 Matrix 用户，Matrix 管理凭据只保留在服务端。旧版本地头像覆盖会在读取和更新时被忽略并清除。

`switchTenant(tenantId)` 只改变未来根 Session 的默认租户。子 Session 继承父 Session 的租户绑定。首次读取模型目录时，如果顶层空白 Session 没有持久绑定，可将它绑定到当前租户，以支持登录后复用空草稿；有历史内容的 Session 和缺少父绑定的子 Session 会失败关闭。Host 在 `uouo_session_tenant` storage domain 持久化每个 Session 的用户、租户、服务 origin 与创建时间；登录时只恢复同一用户和 origin、且租户仍有效的绑定。模型推理、模型元数据与能力调用通过 `listModelsForSession(sessionId)` 和 `listCapabilitiesForSession(sessionId)` 解析 Session 不可变的租户；无 Session 范围的 `listModels()` 和 `listCapabilities()` 为设置页与账号界面读取当前租户。

`listHostConnections`、`renameHostConnection`、`createHostLinkChallenge`、`completeHostLinkChallenge`、`selectHostConnection` 和 `unlinkHostConnection` 使用当前账号和租户访问 Uouo Work Host 目录。Host 类型只有云端和桌面端；Web 与 Desktop 是客户端平台。添加 Host 时会创建一个五分钟有效、仅能由相同账号和租户消费一次的认证挑战；候选 Host 会要求用户填写 Uouo Work 账号和密码，只有挑战创建后重新签发的 Harness 会话才能消费挑战。Desktop 会在系统浏览器打开候选 Host，并停留在设备连接列表；登记成功后也不会自动切换 Host。Uouo Work 会为该账号和租户集中保存 Host 列表及所选端点。Client 会导航到用户选择的 Host Web origin，由该 Host 提供自己的 Workspace 和 Session 历史。Web 客户端可以选择可访问的桌面端 Host，并在该 Host 上执行电脑操作。解除关联只会删除目录记录，不会清除 Host 存储。Loopback 端点仅供对应本机 Desktop 使用；远程客户端需要可访问的地址。

`logout()` 会清除本地身份、中止正在进行的模型请求并删除已保存授权，然后尝试撤销 Harness 会话。持久化 Session 绑定仍属于原用户与租户；之后只有同一用户重新登录且该租户仍有效时才会恢复。Uouo 模型适配器通过服务端 AI 服务中心代理发起请求。直接能力调用只允许服务端批准且无需确认的只读操作；写操作使用 Uouo Work 的 Agent 确认流程。

[Uouo Work connector](../../packages/connector/uouowork/README.zh.md) 会把已发布的租户说明和可执行只读能力注册为 Harness skill。

## 请求凭据

`resolveRequestCredential(url)` 仅限 Host。未登录、凭据删除进行中，以及目标地址不在配置的 `inferenceOrigin` 之内时，它回答 `undefined`；否则返回一个 `AccountRequestCredential`：可直接发送的 `headers` 以 `x-dsh-auth-token` 携带 token，并包含客户端元数据（如有）；`reject()` 仅在已存授权仍与该 token 一致时删除它，并隔离存储失败，使调用方报告的是目标地址的拒绝。使用 `credentialHeaders ?? headers` 计算按凭据区分的缓存键，不计入客户端元数据。其 `revoked` 信号在账号退出该 token 所属的登录时中止，无论退登由用户发起还是由拒绝触发，且在 `deepseek-account/signed-out` 的监听器返回之后；账号模型路由和 DeepSeek Web 提供方让携带该 token 的每个模型、Files、Search 与 Fetch 请求受它约束，因此即使发出请求的插件已卸载，退登仍会结束这些请求。消费方不直接调用它：[`ctx.deepseekAuth`](../../packages/account/deepseek-auth/README.zh.md) 代 `deepseek-account` 模型路由和 DeepSeek Web 提供方索取这份凭据，目标地址位于该路由基础地址的 origin 之下；没有该路由时，位于 `DEEPSEEK_BASE_URL` 的 origin 之下。`reject()` 在被调用时挂载的账号服务上执行，因此请求与目的地应答之间发生的重载仍会移除授权；没有挂载的服务时，授权留给下一个挂载的服务处理。已被替换的账号服务释放的凭据，其信号保持未中止，因为替换后的服务只撤回自己释放的凭据。

按账号计费的模型路由在 `ctx.effect()` 内用 `registerRunningTaskReport(report)` 注册运行中任务报告；只要有报告回答 true，`hasRunningAccountTasks()` 就回答 true，使退登确认能够提醒退登将打断的工作。`deepseek-account/signed-out` 之后取消这些工作由路由插件负责；比插件存活更久的请求通过其凭据的 `revoked` 信号结束，插件为该请求提供的失败回调随后取消这些工作。

## 内嵌 Platform 凭证

PlatformSession 是 getPlatformSession 返回的仅限 Host 快照：origin 指定所配置的 Platform 签发来源，token 包含其已存账号凭证。userId 复制最近一次成功 getProfile 得到的稳定账号 ID；尚无一次成功读取或资料不含 ID 时为 null。快照复用该 ID，不自行发起资料请求，因此 ID 未知时只会让 userId 为 null，而不会延迟调用方；资料读取首次取得稳定 ID 或该 ID 变化时仅通知使用 `watch(signal, true)` 的 Host 订阅者，供标识使用方重新读取快照。使用方以 origin 和 userId 作为持久化浏览器存储的键，为 null 时退回临时存储。账号已退登或读取凭证期间凭证变化时不返回快照；签发来源不匹配时失败。原生使用方负责在凭证变化时使文档失效。账号 Remote API、AccountView 和 AccountDetails 均不包含此快照。

AccountDetails.balance 将充值钱包投影为 value、赠送钱包投影为 bonusWallets，分别保留币种和十进制余额字符串。查询失败不包含钱包数组。

通知查询返回 AccountNotificationBatch，包含服务端的 nextPollAfterSeconds 和按服务端顺序排列的通知。每条 AccountNotification 携带不透明 id、createdAt、可为 null 的 displayUntil、本地化的 title 与 body、有序 actions 以及可选的 JSON data，绝不包含凭证。getNotificationContent 按 id 读取一条通知，包括已消费的通知；reportNotificationEvent 为其上报 displayed、cta_clicked 或 dismissed。通知操作通过 x-client-locale 传递发起界面的语言，不使用语言查询参数。

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.zh.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxdeepseekaccount--deepseekaccount"></a>

### `ctx.deepseekAccount` — `DeepSeekAccount`

Account login, credentials, and client-safe Remote operations.

```ts cordis-catalog
/**
 * Read stored-account presence and the latest login attempt.
 * @returns a snapshot without credentials or PKCE secrets.
 */
@Remote async getState(): Promise<AccountView>

/**
 * Query Platform profile independently of wallet balances.
 * A ready result whose stable profile ID first becomes available or changes notifies identity-enabled watch
 * consumers, so they re-read getPlatformSession; repeated IDs stay silent.
 * @param client - identity of the requesting UI for this call.
 * @returns profile outcome, or null if signed out or the grant changed during the query.
 */
@Remote async getProfile(client: AccountClientMetadata): Promise<AccountDetails['profile'] | null>

/**
 * Query Platform recharge and bonus wallet balances independently of profile data.
 * @param client - identity of the requesting UI for this call.
 * @returns balance outcome, or null if signed out or the grant changed during the query.
 */
@Remote getBalance(client: AccountClientMetadata): Promise<AccountDetails['balance'] | null>

/**
 * Query unconsumed account notifications in server order without reading profile data.
 * @param client - identity of the requesting UI for this call; its language selects the server-authored message.
 * @returns notifications with their next query delay, or null if signed out or the grant changed during the query.
 */
@Remote async getNotifications(client: AccountClientMetadata): Promise<AccountNotificationBatch | null>

/**
 * Query localized content of a notification, including one already consumed.
 * @param id - notification whose content is requested.
 * @param client - identity of the requesting UI; its language selects the localized content.
 * @returns content without changing consumption, or null if signed out or the grant changed.
 */
@Remote async getNotificationContent(id: AccountNotificationId, client: AccountClientMetadata): Promise<AccountNotification | null>

/**
 * Report a notification interaction; the backend decides consumption.
 * @param id - notification the user interacted with.
 * @param event - displayed frame, non-dismiss action click, or explicit dismissal.
 * @param client - identity of the requesting UI for this call.
 * @returns true once the server accepts the event; false if signed out or credentials changed during the call.
 */
@Remote async reportNotificationEvent(id: AccountNotificationId, event: AccountNotificationEvent, client: AccountClientMetadata): Promise<boolean>

/**
 * Open the chat-history export requests of the account signed in now. Host-only: a consumer that imports the
 * export requests it, then follows the task. Every request of one access is sent with the grant stored when the
 * access was opened, so a sequence of requests never continues with another account.
 * @param client - identity of the requesting UI, sent with each request.
 * @returns the requests; each answers null once that grant is replaced or removed.
 */
openChatHistoryExport(client: AccountClientMetadata): ChatHistoryExportAccess

/**
 * Read existing login identity without creating a device or returning credentials.
 * @returns optional device/account identifiers and the provider's OS version string.
 */
async getDeviceIdentity(): Promise<{ deviceId?: string; userId?: AccountUserId; osVersion: string }>

/**
 * Read credentials for the configured embedded-page origin, bound to their account environment, and
 * pair them with the account ID from the last successful profile read; no profile request is made.
 * @returns a Host-only snapshot, or null while signed out or when the credential changed during the read.
 */
async getPlatformSession(): Promise<PlatformSession | null>

/**
 * Release the account credential for one request to `url` as the request
 * carries it, together with its invalidation, which runs on the account
 * service mounted when it is called, and the signal this service aborts
 * when it signs out of that credential. Host-only.
 * @param url - actual request destination or API base URL.
 * @returns the request credential, or undefined for other origins or a signed-out account.
 */
async resolveRequestCredential(url: string): Promise<AccountRequestCredential | undefined>

/**
 * Join an active attempt or start browser authorization.
 * @param client - identity of the requesting UI; a new attempt captures it, and joining retains the original attempt's identity.
 * @param callbackOrigin - browser-accessible loopback HTTP origin, including any SSH local port.
 * @param loginSource - initiating UI, used to return from a failed exchange.
 * @returns the initial snapshot without waiting for browser approval.
 */
@Remote async startSignIn(client: AccountClientMetadata, callbackOrigin: string, loginSource: 'web' | 'desktop'): Promise<AccountView>

/**
 * Cancel only the named attempt; committing attempts settle before returning.
 * @param attemptId - attempt identity from this Host.
 * @returns state after cancellation or an already-started commit.
 */
@Remote async cancelSignIn(attemptId: SignInAttemptId): Promise<AccountView>

/**
 * Remove the local grant while retaining API keys; the provider revokes it in the background.
 * @param client - identity of the requesting UI, captured for the background revocation retries.
 * @returns the signed-out state after local removal; remote failures never restore the grant.
 */
@Remote signOut(client: AccountClientMetadata): Promise<AccountView>

/**
 * Register a report of running work that signing out would interrupt. The
 * plugin billing the account to a model route registers one from within
 * `ctx.effect()`; without any report nothing is known to be running.
 * @param report - answers whether such work is running now.
 * @returns the disposer removing the report.
 */
registerRunningTaskReport(report: () => boolean): () => void

/**
 * Inspect running work before sign-out.
 * @returns whether a registered report says a running task uses the account; false without reports.
 */
@Remote hasRunningAccountTasks(): boolean

/**
 * Subscribe to live credential expiry without replay.
 * @param signal - subscription lifetime; provider disposal also ends it.
 * @returns expiry notifications emitted during the subscription.
 */
@Remote({ mode: 'stream' }) async *watchExpiry(signal: AbortSignal): AsyncIterable<'session-expired'>

/**
 * Subscribe to ordered updates including a complete initial snapshot.
 * @param signal - subscription lifetime; ending it never cancels login.
 * @param includeIdentityChanges - also notify when cached Platform identity changes; defaults to false.
 * @returns complete state with snapshot or credentials-changed event type; credential changes take priority when updates coalesce.
 */
watch(signal: AbortSignal, includeIdentityChanges: boolean = false): AsyncIterable<AccountUpdate>

/**
 * Stream account state without the Host-only identity subscription option.
 * @param signal - subscription lifetime.
 * @returns initial state, login progress, and credential-change updates.
 */
@Remote({ name: 'watch', mode: 'stream' }) watchState(signal: AbortSignal): AsyncIterable<AccountUpdate>
```

Source: [`packages/account/deepseek-account/src/index.ts`](../../packages/account/deepseek-account/src/index.ts)

<a id="ctxdeepseekauth--deepseekauth"></a>

### `ctx.deepseekAuth` — `DeepSeekAuth`

`ctx.deepseekAuth`: the two DeepSeek credential kinds behind one request-authorization operation.

```ts cordis-catalog
/**
 * Connect the deployment a model route plugin's settings name for one kind. Call it from within `ctx.effect()`.
 * @param kind - the kind the plugin's route bills.
 * @param route - provider route the plugin registers; {@link routeKind} answers `kind` for it while connected.
 * @param connection - reads the plugin's current settings; a throw marks the kind unresolved for that operation.
 * @returns the disposer removing the connection.
 * @throws {DeepSeekAuthError} code `DUPLICATE_CONNECTION` when the kind is already connected.
 */
connect(kind: DeepSeekAuthKind, route: string, connection: () => DeepSeekAuthConnection): () => void

/**
 * The kind that bills a conversation on one model route.
 * @param route - provider route of a model request; undefined names none.
 * @returns the kind connected under that route, or undefined for a route no plugin connected.
 */
routeKind(route: string | undefined): DeepSeekAuthKind | undefined

/**
 * The kinds one request can authenticate with, in the order its billing tries them, each bound to its destination.
 * Nothing is read from a credential store.
 * @param request - the request.
 * @returns candidates and unresolved kinds, first preferred; empty when the destination accepts no kind the
 *   billing allows or no allowed kind serves an absolute destination.
 */
candidates(request: DeepSeekAuthRequest): (DeepSeekAuthCandidate | DeepSeekAuthUnresolved)[]

/**
 * Release the credential of the first candidate that has one. A later candidate is not read once an earlier one
 * has a credential, fails to read, or does not resolve.
 * @param request - the request.
 * @param signal - cancellation for the lookups.
 * @returns the authorization, or undefined when no candidate has a credential.
 * @throws {DeepSeekAuthError} code `UNRESOLVED_CONNECTION` at an unresolved kind, `INVALID_CREDENTIAL` for an
 *   unusable API key; store failures propagate.
 */
async authorize(request: DeepSeekAuthRequest, signal?: AbortSignal): Promise<DeepSeekAuthorization | undefined>
```

Source: [`packages/account/deepseek-auth/src/index.ts`](../../packages/account/deepseek-auth/src/index.ts)

<a id="ctxuouoaccount--uouoworkaccount"></a>

### `ctx.uouoAccount` — `UouoWorkAccount`

Keeps the Platform bearer in Host memory and the Host credential store, synchronizes Matrix profile photos, and binds task Sessions to a tenant. An unstarted top-level Session follows the active tenant until its first conversation content.

```ts cordis-catalog
/** Resolve the active tenant for one authenticated account without using caller-supplied tenant data.
 * @param userId - verified Uouo Work account identifier from the Remote principal.
 * @returns the current tenant and this account's issuing origin, or undefined when signed out or tenantless.
 */
activeTenantForUser(userId: string): { readonly tenantId: UouoTenantId; readonly origin: string } | undefined

/**
 * Resolve the legacy tenant of ownerless Host Workspaces for one active tenant.
 * @param tenantId - active Uouo tenant id.
 * @returns Workspace ids whose earliest bound Session belongs to the tenant.
 */
ownerLegacyWorkspaceIds(tenantId: string): readonly string[]

/**
 * Resolve the stored owning Uouo account and tenant of one bound Session.
 * @param sessionId - Session identity.
 * @returns stored owner tuple, or undefined when the Session has no tenant binding.
 */
sessionOwnerScope(sessionId: SessionId): { readonly userId: string; readonly tenantId: string; readonly origin: string } | undefined

/**
 * Resolve the signed-in Host owner account's Uouo identity and active tenant.
 * @returns the signed-in user, active tenant or null when tenantless, and issuing origin; undefined before any Uouo sign-in.
 */
activeOwnerScope(): { readonly userId: UouoUserId; readonly tenantId: UouoTenantId | null; readonly origin: string } | undefined

/**
 * Resolve the account and tenant of the most recent account-scope transition for scoped preferences.
 * @returns the last active user, tenant or null, and issuing origin; undefined before any sign-in selects a tenant.
 */
activeSettingsScope(): { readonly userId: string; readonly tenantId: string | null; readonly origin: string } | undefined

/** Run a Session operation under the owner recorded by its durable tenant binding.
 * @param sessionId - Session whose stored owner and tenant select the account.
 * @param run - operation that reads the selected account state.
 * @returns the operation result after it settles under that account.
 * @throws when the Session binding, account grant, or deployment origin does not match.
 */
async withSessionAccount<T>(sessionId: SessionId, run: () => Promise<T>): Promise<T>

/**
 * Bind a new top-level Session to the principal on the current Host call.
 * @param sessionId - live Session just created by the calling Host handler.
 * @returns resolution after the binding is durable. An owner Session remains unbound when no Uouo account or tenant is selected.
 * @throws when a Uouo user has no active account or tenant, the Session is not new and top-level,
 * or an existing binding belongs to another account.
 */
async bindSessionForCurrentAccount(sessionId: SessionId): Promise<void>

/**
 * Read account state without exposing a bearer or PKCE verifier.
 * @returns client-safe identity and tenant state.
 */
@Remote getSnapshot(): UouoAccountSnapshot

/**
 * Read the signed-in user's current Uouo Work profile photo.
 * @param userId - expected Uouo Work user id; prevents reads from crossing an account switch.
 * @returns the bounded Matrix thumbnail data URL, or null when the account has no profile photo.
 * @throws when the current account does not match userId or Uouo Work cannot read the Matrix profile photo.
 */
@Remote async getAvatar(userId: UouoUserId): Promise<string | null>

/**
 * Upload, synchronize, or remove the signed-in user's Uouo Work profile photo.
 * @param userId - expected Uouo Work user id; prevents writes from crossing an account switch.
 * @param value - bounded PNG, JPEG, or WebP data URL, or null to remove it.
 * @returns the normalized shared profile photo, or null after removing it.
 * @throws when the current account does not match userId, the value is invalid, or Uouo Work cannot synchronize the photo.
 */
@Remote async setAvatar(userId: UouoUserId, value: string | null): Promise<string | null>

/**
 * Read the supported account display preferences from Uouo Work.
 * @param userId - expected Uouo Work user id; prevents reads from crossing an account switch.
 * @returns the saved display language and theme mode, when configured.
 * @throws when the current account does not match userId or the Harness preferences API is unavailable.
 */
@Remote async getPreferences(userId: UouoUserId): Promise<UouoAccountPreferences>

/**
 * Save supported display preferences to the account shared with Uouo Work.
 * @param userId - expected Uouo Work user id; prevents writes from crossing an account switch.
 * @param value - nonempty partial display language and theme update.
 * @returns the saved display language and theme mode, when configured.
 * @throws when the current account does not match userId, the patch is empty, or the Harness preferences API is unavailable.
 */
@Remote async setPreferences(userId: UouoUserId, value: UouoAccountPreferences): Promise<UouoAccountPreferences>

/**
 * Read the linked DSH Hosts for one active tenant membership.
 * @param userId - expected signed-in Uouo Work account identifier.
 * @param tenantId - active tenant whose linked Hosts are listed.
 * @returns linked endpoints and the account's selected Host for that tenant.
 */
@Remote async listHostConnections(userId: UouoUserId, tenantId: UouoTenantId): Promise<UouoHostDirectory>

/**
 * Rename an existing Host connection without changing its endpoint or execution location.
 * @param userId - expected signed-in Uouo Work account identifier.
 * @param tenantId - active tenant that owns the link.
 * @param hostId - existing account-and-tenant Host connection.
 * @param name - new display name.
 * @returns saved Host connection without credentials.
 */
@Remote async renameHostConnection(userId: UouoUserId, tenantId: UouoTenantId, hostId: UouoHostConnectionId, name: string): Promise<UouoHostConnection>

/**
 * Create a one-time request that a candidate Host can consume after password reauthentication.
 * @param userId - expected signed-in Uouo Work account identifier.
 * @param tenantId - active tenant that owns the pending link.
 * @param input - requested Host name, origin and execution location.
 * @returns a short-lived opaque token to pass to the candidate Host in a URL fragment.
 */
@Remote async createHostLinkChallenge(userId: UouoUserId, tenantId: UouoTenantId, input: { readonly name: string; readonly endpoint: string; readonly kind: 'cloud' | 'desktop' }): Promise<UouoHostLinkChallenge>

/**
 * Complete a pending Host link using the fresh Harness session created by password reauthentication.
 * @param userId - expected signed-in Uouo Work account identifier.
 * @param tenantId - tenant to verify and associate with the candidate Host.
 * @param token - opaque, short-lived token issued by createHostLinkChallenge.
 * @returns the Host connection that the account may now select.
 */
@Remote async completeHostLinkChallenge(userId: UouoUserId, tenantId: UouoTenantId, token: string): Promise<UouoHostConnection>

/**
 * Select one linked Host as the account's active Host for the tenant.
 * @param userId - expected signed-in Uouo Work account identifier.
 * @param tenantId - tenant that owns the selected link.
 * @param hostId - Host connection returned by listHostConnections.
 * @returns the selected account-level Host ID.
 */
@Remote async selectHostConnection(userId: UouoUserId, tenantId: UouoTenantId, hostId: UouoHostConnectionId): Promise<UouoHostConnectionId>

/**
 * Unlink a Host from one tenant without deleting its data.
 * @param userId - expected signed-in Uouo Work account identifier.
 * @param tenantId - tenant that owns the link.
 * @param hostId - Host connection returned by listHostConnections.
 * @returns void after the registry confirms removal.
 */
@Remote async unlinkHostConnection(userId: UouoUserId, tenantId: UouoTenantId, hostId: UouoHostConnectionId): Promise<void>

/**
 * Return the validated Uouo origin for Office mode navigation.
 * @returns the configured HTTPS or enabled loopback origin used by Desktop and Web clients.
 */
@Remote getServiceOrigin(): string

/**
 * Subscribe to account changes; the first item is a complete snapshot.
 * @param signal - stream lifetime; aborting it never signs out the account.
 * @returns ordered state snapshots.
 */
@Remote({ mode: 'stream' }) async *watch(signal: AbortSignal): AsyncIterable<UouoAccountUpdate>

/**
 * Create a PKCE authorize URL for the application-owned Uouo browser view.
 * @param tenantId - optional tenant to request during initial authorization.
 * @returns authorize URL, remembered email hint when available, and exact Desktop or Web callback URI; verifier stays in Host memory.
 */
@Remote async startLogin(tenantId?: UouoTenantId): Promise<UouoLoginRequest>

/** Start an explicit Uouo Work password reauthentication for a Host link.
 * @param tenantId - tenant that the new authorization must select.
 * @returns PKCE authorize URL, attempt ID, and exact callback URI.
 * @throws when the account is signed out, the tenant is unavailable, or another login is pending.
 */
@Remote async startHostLinkReauthentication(tenantId: UouoTenantId): Promise<UouoLoginRequest>

/**
 * Cancel one pending browser login and discard its PKCE state.
 * @param attemptId - local attempt returned by startLogin.
 */
@Remote cancelLogin(attemptId: UouoLoginAttemptId): void

/**
 * Fetch tenant memberships for the signed-in account.
 * @returns active memberships; tokens and inactive memberships stay private.
 */
@Remote async listTenants(): Promise<readonly UouoTenant[]>

/**
 * Read the selected tenant's capability and skill catalog.
 * @returns safe catalog metadata; non-executable capabilities remain visible with their policy fields.
 */
@Remote async listCapabilities(): Promise<UouoCapabilityCatalog>

/**
 * Read the immutable tenant catalog assigned to one Session.
 * @param sessionId - live Session whose tenant was captured at creation.
 * @returns capabilities and skills for that Session's tenant.
 * @throws when the Session has no active-user tenant binding.
 */
@sessionAccount async listCapabilitiesForSession(sessionId: SessionId): Promise<UouoCapabilityCatalog>

/**
 * Select the default tenant for Sessions created from now on.
 * @param tenantId - one active membership from listTenants.
 * @returns complete account snapshot after the selection.
 */
@Remote async switchTenant(tenantId: UouoTenantId): Promise<UouoAccountSnapshot>

/**
 * Clear local identity and abort model calls before asking Uouo to revoke the Platform session.
 * @returns signed-out state and whether server revocation was confirmed.
 */
@Remote async logout(): Promise<UouoLogoutResult>

/**
 * Resolve a durable tenant binding for one live Session. An unstarted top-level Session follows the active tenant;
 * a Session with conversation content keeps its tenant unless its binding is unavailable or belongs to an older account or origin.
 * @param sessionId - Session identity stamped on an LLM request.
 * @returns the Session tenant after applying active-tenant and stale-binding rules.
 * @throws when the Session belongs to another user or the account is signed out.
 */
@sessionAccount async getTenantForSession(sessionId: SessionId): Promise<UouoTenantId>

/**
 * Read the active tenant catalog for model selectors.
 * @param signal - optional cancellation for this catalog request.
 * @returns server models belonging to the currently selected tenant.
 */
async listModels(signal?: AbortSignal): Promise<UouoModelCatalog>

/**
 * Read the model catalog for the tenant currently resolved for one Session.
 * @param sessionId - live Session whose resolved tenant supplies the catalog.
 * @param signal - optional cancellation for this catalog request.
 * @returns server models belonging to that Session's tenant.
 * @throws when the Session has no active-user tenant binding.
 */
@sessionAccount async listModelsForSession(sessionId: SessionId, signal?: AbortSignal): Promise<UouoModelCatalog>

/**
 * Read the latest models for a model picker, using the Session's active tenant binding or the current active tenant's catalog.
 * An unstarted top-level live Session follows the active tenant after a tenant switch.
 * Bindings from an earlier deployment origin or account identity remain usable while their tenant is active;
 * unbound or inactive historical bindings read the active tenant catalog.
 * @param sessionId - Session whose model picker is open; it does not need to be live.
 * @param signal - optional cancellation for this catalog request.
 * @returns models for the Session tenant, or the active tenant for an unbound or unusable historical binding.
 * @throws when the account, tenant, or model catalog is unavailable.
 */
@sessionAccount async listModelsForSelection(sessionId: SessionId, signal?: AbortSignal): Promise<UouoModelCatalog>

/**
 * Verify a selected model against the Session tenant and bind an unbound live Session to the active tenant.
 * Top-level Sessions without conversation content follow the active tenant; Sessions with conversation content keep
 * their existing tenant.
 * @param sessionId - live Session whose user selected a Uouo Work model.
 * @param modelId - selected catalog model id or the tenant-default alias.
 * @returns whether the Session received a new durable tenant binding.
 * @throws when the selected model is unavailable, the Session belongs to another user, or the binding cannot be stored.
 */
@sessionAccount async bindSessionForModelSelection(sessionId: SessionId, modelId: string): Promise<boolean>

/**
 * Send one model request through the tenant captured by its Session.
 * @param sessionId - originating Session; it is never rebound after a tenant switch.
 * @param modelId - tenant model id selected by the LLM adapter.
 * @param request - provider-neutral messages, tools, and generation options.
 * @param attribution - provider identity headers; authorization is always owned by this service.
 * @param signal - LLM request cancellation.
 * @returns complete response and tool calls from the tenant model endpoint.
 */
@sessionAccount async completeForSession( sessionId: SessionId, modelId: string, request: UouoCompletionRequest, attribution: Readonly<Record<string, string>>, signal?: AbortSignal, ): Promise<UouoCompletion>

/**
 * Invoke one approved read-only capability using the Session's immutable tenant binding.
 * @param sessionId - originating Session; it is never rebound after tenant switching.
 * @param capabilityId - capability id from the tenant catalog.
 * @param input - JSON object validated by the registered capability schema on the server.
 * @param signal - caller cancellation.
 * @returns a typed result for one of the first-party read-only catalog capabilities.
 * @throws when the Session is unbound, the capability requires approval, or the API fails.
 */
@sessionAccount async invokeCapabilityForSession( sessionId: SessionId, capabilityId: string, input: Readonly<Record<string, unknown>>, signal?: AbortSignal, ): Promise<UouoCapabilityResult>

/** Create an idempotent draft Uouo Work task for one Harness Session tenant.
 * @param sessionId - Harness Session whose tenant owns the task.
 * @param input - stable request ID, business domain, goal, and optional title.
 * @param signal - optional cancellation for the Platform request.
 * @returns the server-owned Task summary.
 */
@sessionAccount async handoffTaskForSession( sessionId: SessionId, input: { requestId: string; domain: UouoTaskDomain; title?: string; goal: string }, signal?: AbortSignal, ): Promise<UouoAgentTaskSummary>

/** Read only a Task owned by the actor and tenant bound to one Harness Session.
 * @param sessionId - Harness Session whose tenant and user own the task.
 * @param taskId - Uouo Work Task identifier.
 * @param signal - optional cancellation for the Platform request.
 * @returns the server-owned Task summary.
 */
@sessionAccount async getTaskForSession(sessionId: SessionId, taskId: string, signal?: AbortSignal): Promise<UouoAgentTaskSummary>

/** Read source-classified facts or a recorded plan for a record owned by this Session's Task.
 * @param sessionId - Harness Session whose tenant and user own the Task.
 * @param taskId - Uouo Work Task identifier.
 * @param recordId - supply-chain record already associated with that Task.
 * @param signal - optional cancellation for the Platform request.
 * @returns validated scenario facts or plan with freshness, approval, and execution summaries when present.
 */
@sessionAccount async getSupplyChainFactsForSession( sessionId: SessionId, taskId: string, recordId: string, signal?: AbortSignal, ): Promise<UouoSupplyChainFacts>

/** Record or refresh Uouo Work's deterministic replenishment decision proposal.
 * @param sessionId - Harness Session whose tenant and user own the Task.
 * @param taskId - owned Uouo Work Task identifier.
 * @param recordId - replenishment record associated with that Task.
 * @param reason - required explanation when revising a prior decision after facts changed.
 * @param signal - caller cancellation.
 * @returns a bounded proposal summary that still requires Uouo Work review.
 */
@sessionAccount async proposeSupplyChainDecisionForSession( sessionId: SessionId, taskId: string, recordId: string, reason?: string, signal?: AbortSignal, ): Promise<UouoSupplyChainDecisionSummary>

/** Record a deterministic two-location inventory transfer proposal in Uouo Work.
 * @param sessionId - Harness Session whose tenant and user own the Task.
 * @param taskId - owned Uouo Work Task identifier.
 * @param input - product, locations, and tenant policy inputs for the transfer rules.
 * @param requestId - stable Harness tool call ID used to retry the same proposal safely.
 * @param signal - caller cancellation.
 * @returns a bounded facts and calculation summary that still requires Uouo Work review.
 */
@sessionAccount async planSupplyChainTransferForSession( sessionId: SessionId, taskId: string, input: { sku: string productId: string variantId: string siteCode: string sourceLocationId: string destinationLocationId: string targetCoverDays: number sourceSafetyQuantity: number destinationSafetyQuantity: number }, requestId: string, signal?: AbortSignal, ): Promise<UouoSupplyChainTransferProposal>

/** Submit an already prepared transfer after Uouo Work confirms its linked Workflow approval, or reconcile an unknown result.
 * @param sessionId - Harness Session whose tenant and user own the Task.
 * @param taskId - owned Uouo Work Task identifier.
 * @param recordId - owned inventory transfer record identifier.
 * @param input - approved decision and fixed connector operation.
 * @param requestId - stable Harness tool call ID for submit idempotency.
 * @param signal - caller cancellation.
 * @returns bounded execution status without the underlying planning event.
 */
@sessionAccount async executeSupplyChainTransferForSession( sessionId: SessionId, taskId: string, recordId: string, input: { action: 'submit' | 'reconcile' connectorId: string decisionEventId: string idempotencyKey?: string externalReference?: string | null }, requestId: string, signal?: AbortSignal, ): Promise<UouoSupplyChainTransferExecution>

/** Submit an approved, prepared procurement draft or reconcile an unknown submission result.
 * @param sessionId - Harness Session whose tenant and user own the Task.
 * @param taskId - owned Uouo Work Task identifier.
 * @param recordId - owned procurement record identifier.
 * @param input - approved decision, authorized connector, and optional original reconciliation key.
 * @param requestId - stable Harness tool call ID for submit idempotency.
 * @param signal - caller cancellation.
 * @returns bounded execution status without the underlying planning event.
 */
async executeSupplyChainProcurementForSession( sessionId: SessionId, taskId: string, recordId: string, input: { action: 'submit' | 'reconcile' connectorId: string decisionEventId: string idempotencyKey?: string externalReference?: string | null }, requestId: string, signal?: AbortSignal, ): Promise<UouoSupplyChainProcurementExecution>

/** Record a completed manual supply-chain action for review in Uouo Work.
 * @param sessionId - Harness Session whose tenant and user own the Task.
 * @param taskId - owned Uouo Work Task identifier.
 * @param recordId - owned replenishment or transfer record identifier.
 * @param input - current decision and user-provided action, external reference, evidence reference, and note.
 * @param requestId - stable Harness tool call ID used to derive the receipt idempotency key.
 * @param signal - caller cancellation.
 * @returns bounded receipt summary awaiting Uouo Work review; this method does not perform the reported action.
 */
@sessionAccount async reportSupplyChainExecutionReceiptForSession( sessionId: SessionId, taskId: string, recordId: string, input: { decisionEventId: string actionType: 'purchase_order_reported' | 'inventory_transfer_reported' | 'other' externalReference: string evidenceReference: string note: string }, requestId: string, signal?: AbortSignal, ): Promise<UouoSupplyChainExecutionReceipt>

/** Create a procurement proposal from the current replenishment decision and saved supplier selection.
 * @param sessionId - Harness Session whose tenant and user own the Task.
 * @param taskId - owned Uouo Work Task identifier.
 * @param input - replenishment decision and explicit inbound quantity policy.
 * @param requestId - stable Harness tool call ID used for safe retries.
 * @param signal - caller cancellation.
 * @returns a bounded proposal that still requires review in Uouo Work.
 */
@sessionAccount async planSupplyChainProcurementForSession( sessionId: SessionId, taskId: string, input: { sourceRecordId: string; sourceDecisionEventId: string; quantityBasis: 'with_confirmed_inbound' | 'without_inbound' }, requestId: string, signal?: AbortSignal, ): Promise<UouoSupplyChainProcurementProposal>

/** List safe supply-chain record summaries attached to an owned Task.
 * @param sessionId - Harness Session whose tenant and user own the Task.
 * @param taskId - Uouo Work Task identifier.
 * @param signal - optional cancellation for the Platform request.
 * @returns task-scoped records without workflow or execution event contents.
 */
@sessionAccount async listSupplyChainRecordsForSession( sessionId: SessionId, taskId: string, signal?: AbortSignal, ): Promise<{ readonly total: number; readonly records: readonly UouoSupplyChainRecordSummary[] }>

/** Create or reuse an owned replenishment record linked to one Uouo Work Task.
 * @param sessionId - Harness Session whose tenant and user own the Task.
 * @param taskId - Uouo Work Task identifier.
 * @param input - catalog-backed SKU context and stable idempotency key.
 * @param signal - optional cancellation for the Platform request.
 * @returns safe record summary and whether this request created it.
 */
@sessionAccount async createSupplyChainRecordForSession( sessionId: SessionId, taskId: string, input: { title?: string sku: string productId: string variantId: string siteCode: string locationId: string idempotencyKey: string }, signal?: AbortSignal, ): Promise<{ readonly created: boolean; readonly record: UouoSupplyChainRecordSummary }>

/** Start or continue a source-free Agent Task turn under per-action approval policy.
 * @param sessionId - Harness Session whose tenant and user own the task.
 * @param input - Task identifier, stable request ID, and user message.
 * @param signal - optional cancellation for the Platform request.
 * @returns the server-owned Task summary after the event stream opens.
 */
@sessionAccount async sendTaskMessageForSession( sessionId: SessionId, input: { taskId: string; requestId: string; message: string }, signal?: AbortSignal, ): Promise<UouoAgentTaskSummary>
```

Types: [SessionId](core.zh.md) · [UouoHostConnection](../../packages/account/uouowork-account/README.zh.md#host-connection-types) · [UouoHostConnectionId](../../packages/account/uouowork-account/README.zh.md#host-connection-types) · [UouoHostDirectory](../../packages/account/uouowork-account/README.zh.md#host-connection-types) · [UouoHostLinkChallenge](../../packages/account/uouowork-account/README.zh.md#host-connection-types) · [UouoSupplyChainDecisionSummary](../../packages/account/uouowork-account/README.zh.md#supply-chain-result-types) · [UouoSupplyChainExecutionReceipt](../../packages/account/uouowork-account/README.zh.md#supply-chain-result-types) · [UouoSupplyChainFacts](../../packages/account/uouowork-account/README.zh.md#supply-chain-result-types) · [UouoSupplyChainProcurementExecution](../../packages/account/uouowork-account/README.zh.md#supply-chain-result-types) · [UouoSupplyChainProcurementProposal](../../packages/account/uouowork-account/README.zh.md#supply-chain-result-types) · [UouoSupplyChainRecordSummary](../../packages/account/uouowork-account/README.zh.md#supply-chain-result-types) · [UouoSupplyChainTransferExecution](../../packages/account/uouowork-account/README.zh.md#supply-chain-result-types) · [UouoSupplyChainTransferProposal](../../packages/account/uouowork-account/README.zh.md#supply-chain-result-types)

Source: [`packages/account/uouowork-account/src/index.ts`](../../packages/account/uouowork-account/src/index.ts)

<a id="deepseek-account-events"></a>

### `deepseek-account/*` events

<a id="deepseek-accountmodel-sign-in-required--emit"></a>

#### `deepseek-account/model-sign-in-required` — emit

An account model request requires the user to sign in.

```ts cordis-catalog
/** An account model request requires the user to sign in.
 * @mode emit
 */
'deepseek-account/model-sign-in-required'(): void
```

Source: [`packages/account/deepseek-account/src/types.ts`](../../packages/account/deepseek-account/src/types.ts)

<a id="deepseek-accountsession-expired--emit"></a>

#### `deepseek-account/session-expired` — emit

Server rejection removed the current account credential; this notification is not replayed.

```ts cordis-catalog
/** Server rejection removed the current account credential; this notification is not replayed.
 * @mode emit
 */
'deepseek-account/session-expired'(): void
```

Source: [`packages/account/deepseek-account/src/types.ts`](../../packages/account/deepseek-account/src/types.ts)

<a id="deepseek-accountsigned-out--emit"></a>

#### `deepseek-account/signed-out` — emit

Local grant removal has completed. After the listeners return, the `revoked` signal of that grant's request credentials aborts.

```ts cordis-catalog
/** Local grant removal has completed. After the listeners return, the `revoked` signal of that grant's request credentials aborts.
 * @mode emit
 */
'deepseek-account/signed-out'(): void
```

Source: [`packages/account/deepseek-account/src/index.ts`](../../packages/account/deepseek-account/src/index.ts)

<a id="uouo-account-events"></a>

### `uouo-account/*` events

<a id="uouo-accountsigned-out--emit"></a>

#### `uouo-account/signed-out` — emit

A Uouo Platform session was removed and all calls using it were aborted. @mode emit

```ts cordis-catalog
/** A Uouo Platform session was removed and all calls using it were aborted. @mode emit */
'uouo-account/signed-out'(): void
```

Source: [`packages/account/uouowork-account/src/index.ts`](../../packages/account/uouowork-account/src/index.ts)

<a id="uouo-accounttenant-changed--emit"></a>

#### `uouo-account/tenant-changed` — emit

The default tenant for future Sessions changed.

```ts cordis-catalog
/**
 * The default tenant for future Sessions changed.
 * @param tenantId - new tenant, or null after sign-out.
 * @mode emit
 */
'uouo-account/tenant-changed'(tenantId: UouoTenantId | null): void
```

Source: [`packages/account/uouowork-account/src/index.ts`](../../packages/account/uouowork-account/src/index.ts)
<!-- END GENERATED cordis-surface -->

账号服务定义提供 getState、getProfile、getBalance、getNotifications、getNotificationContent、reportNotificationEvent、startSignIn、cancelSignIn、signOut、watch 及仅限 Host 的 resolveRequestCredential、registerRunningTaskReport 和 getPlatformSession。平台提供者使用 AuthorizationFlow 和私有 GrantRecord 实现这些操作。AccountView 区分本地存在与服务器验证；尝试 ID 将取消绑定到单次本地流程。AccountUpdate 的 state 携带完整 AccountView，type 为 snapshot 时表示首次或进度更新，为 credentials-changed 时表示凭据写入或删除。待发送的凭据变化优先于进度更新。参见[账号包](../../packages/account/deepseek-account/README.zh.md)。

`AccountClientMetadata` 携带调用方 `DSH_CLIENT_VERSION` 提供的 `version`、当前界面 `locale`，以及操作发起时采样的 `timezoneOffsetSeconds`。偏移为本地时间减 UTC 的秒数：UTC+8 对应 `28800`。其中不含凭证。登录申请在兑换及取消期间保留发起时的元数据；退出操作为撤销重试保留其元数据。
