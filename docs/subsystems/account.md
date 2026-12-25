# Account services

English | [中文](account.zh.md)

The account service of [dsh-deepseek-account](../../packages/account/deepseek-account) signs the user in through the system browser, stores the resulting grant as a credential record of the [credential seam](credentials.md), and releases per-request account credentials to Host consumers. Consumers name the destination of one request and receive the headers that request carries; they never read the stored token, choose its header, or decide which origin may receive it. Clients observe account state through the `account` Remote namespace, which carries no credential.

Source: [`packages/account/deepseek-account/src/index.ts`](../../packages/account/deepseek-account/src/index.ts)

## Uouo Work account

The Desktop and Web compositions mount [`UouoWorkAccount`](../../packages/account/uouowork-account/src/index.ts) as `ctx.uouoAccount` and expose the `uouoworkAccount` Remote namespace in place of the legacy DeepSeek account service. Web uses the Host owner identity, so the account and tenant are shared by that Web Host; the composition does not provide per-browser Session isolation. The two account services use separate namespaces, so other profiles may retain the legacy service.

The Host creates a one-use PKCE request and receives its code on an exact callback: Desktop uses a loopback URL, while Web uses the advertised Web URL and requires its exact HTTPS callback URI in Uouo Work's `HARNESS_WEB_REDIRECT_URIS` allowlist. It exchanges the code with Uouo Work, keeps the active Platform bearer in Host memory, and exposes only the user and active tenant in account snapshots. The bearer is saved in the DSH credential store under a Uouo-origin-specific grant, restored while unexpired, and removed on logout, expiry, or Platform 401. The PKCE verifier never enters renderer state, the credential store, or Session content. When Uouo Work launches Web Agent mode, Remote detects the `dsh_client=1&dsh_surface=web` launch query and redirects to the Uouo authorization route before displaying its unauthenticated Host page. After the callback verifies PKCE state and the Uouo identity, Remote issues its owner cookie and the browser returns to the advertised Agent URL; an existing Host Uouo session requires the same identity.

The Host stores only the last successfully signed-in email in `uouo_login_hint` and adds it to the next authorize URL as `email`, allowing the Uouo Work login page to prefill it after unified sign-out clears browser storage. This preference contains no password or bearer credential.

`getAvatar(userId)` reads the current Matrix avatar through the authenticated Uouo Work Harness API and returns its bounded thumbnail data URL. `setAvatar(userId, value)` uploads or removes the shared Matrix profile photo and updates the Uouo Work `user_profiles.avatarUrl` cache. The server derives the Matrix user from the active Harness session and keeps its Matrix admin credential server-side. Legacy local avatar overrides are ignored and removed during reads and updates.

`switchTenant(tenantId)` changes the default tenant for future root Sessions. A child Session inherits its parent's binding. On first model-catalog use, a blank top-level Session without a durable binding can claim the current tenant, covering an empty draft reused after sign-in; Sessions with history and children without a parent binding fail closed. The Host persists each Session's user, tenant, service origin, and creation time in the `uouo_session_tenant` storage domain; on sign-in, it restores only bindings for the same user and origin whose tenant is still active. Model inference, model metadata, and capability calls resolve the Session's immutable tenant through `listModelsForSession(sessionId)` and `listCapabilitiesForSession(sessionId)`; unscoped `listModels()` and `listCapabilities()` read the active tenant for settings and account UI.

`listHostConnections`, `renameHostConnection`, `createHostLinkChallenge`, `completeHostLinkChallenge`, `selectHostConnection`, and `unlinkHostConnection` use the active account and tenant to access the Uouo Work Host directory. Host kinds are Cloud and Desktop; Web and Desktop are client platforms. Adding a Host creates a five-minute, single-use challenge. The candidate Host requires the user to enter their Uouo Work account and password; only a newly issued Harness session for the same account and tenant, created after the challenge, can consume it. Desktop opens that Host in the system browser and remains on its device list; successful registration does not switch Hosts. Uouo Work persists the list and selected endpoint centrally for that account and tenant. A Client navigates to a selected Host's Web origin; that Host serves its own Workspace and Session history. A Web client can select a reachable Desktop Host to run computer operations on that Host. Unlinking removes the directory association and leaves Host storage intact. Loopback endpoints remain available only to their local Desktop; remote clients need a reachable address.

`logout()` clears the local identity and aborts in-flight account model requests, removes the saved grant, then attempts Harness-session revocation. Persisted Session bindings remain attached to their original user and tenant; a later sign-in restores only still-active memberships for that same user. The Uouo model adapter is a server-side AI Service Center proxy. Direct capability calls are restricted to server-approved read-only operations that require no confirmation; writes use Uouo Work's Agent confirmation flow.

The [Uouo Work connector](../../packages/connector/uouowork/README.md) registers published tenant instructions and executable read-only capabilities as Harness skills.

## Request credentials

`resolveRequestCredential(url)` is Host-only. It answers `undefined` while signed out, during credential removal, and for any destination outside the configured `inferenceOrigin`; otherwise it returns an `AccountRequestCredential` whose ready-to-send `headers` carry the token as `x-dsh-auth-token` and include any client metadata, and whose `reject()` removes the stored grant only while it still matches that token, containing storage failures so the caller reports the destination's rejection. Use `credentialHeaders ?? headers` for credential-scoped cache keys to exclude client metadata. Its `revoked` signal aborts when the account signs out of the sign-in that token belongs to, by the user or after a rejection, once the `deepseek-account/signed-out` listeners have returned; the account model route and the DeepSeek web providers run each model, Files, Search, and Fetch request that carries the token under it, so a sign-out ends those requests even after the plugin that sent them has unloaded. Consumers do not call it themselves: [`ctx.deepseekAuth`](../../packages/account/deepseek-auth/README.md) asks for the credential on behalf of the `deepseek-account` model route and the DeepSeek web providers, for a destination under the origin of that route's base URL or, without that route, of `DEEPSEEK_BASE_URL`. `reject()` runs on the account service mounted when it is called, so a reload between a request and the destination's answer still removes the grant; without a mounted service it leaves the grant for the next one to reject. A credential released by an account service that has since been replaced keeps an unaborted signal, because the replacement withdraws only the credentials it released.

Model routes that bill the account register a running-task report with `registerRunningTaskReport(report)` inside `ctx.effect()`; `hasRunningAccountTasks()` answers true while any report does, so the sign-out confirmation can warn about work the sign-out interrupts. The route plugin owns cancellation of that work after `deepseek-account/signed-out`; a request that outlives the plugin ends through its credential's `revoked` signal, and the plugin's failure callback for that request cancels the work.

## Embedded Platform credentials

PlatformSession is a Host-only snapshot from getPlatformSession: origin names the configured Platform issuer and token contains its stored account credential. userId repeats the stable account ID from the most recent successful getProfile, and is null until one succeeds or when that profile carries no ID. The snapshot reuses that ID without issuing a profile request of its own, so an unknown ID leaves userId null instead of delaying the caller; a profile read whose stable ID first becomes available or changes notifies only Host subscribers using `watch(signal, true)`, which lets identity consumers re-read the snapshot. Consumers key persistent browser storage by origin and userId and fall back to temporary storage for null. Signed-out accounts and credentials changed during the credential read return no snapshot; a mismatched issuer fails. Native consumers own document invalidation when credentials change. This snapshot is excluded from account Remote API, AccountView, and AccountDetails.

AccountDetails.balance projects recharge wallets in value and promotional wallets in bonusWallets, with independent currency and decimal balance strings. Failed queries contain no wallet arrays.

Notification queries return an AccountNotificationBatch with the server's nextPollAfterSeconds and its notifications in server order. Each AccountNotification carries an opaque id, createdAt, a nullable displayUntil, localized title and body, ordered actions, and optional JSON data, never credentials. getNotificationContent reads one notification by id, including consumed ones, and reportNotificationEvent reports displayed, cta_clicked, or dismissed for it. Notification operations use the initiating UI language through x-client-locale, without a language query parameter.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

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

Types: [SessionId](core.md) · [UouoHostConnection](../../packages/account/uouowork-account/README.md#host-connection-types) · [UouoHostConnectionId](../../packages/account/uouowork-account/README.md#host-connection-types) · [UouoHostDirectory](../../packages/account/uouowork-account/README.md#host-connection-types) · [UouoHostLinkChallenge](../../packages/account/uouowork-account/README.md#host-connection-types) · [UouoSupplyChainDecisionSummary](../../packages/account/uouowork-account/README.md#supply-chain-result-types) · [UouoSupplyChainExecutionReceipt](../../packages/account/uouowork-account/README.md#supply-chain-result-types) · [UouoSupplyChainFacts](../../packages/account/uouowork-account/README.md#supply-chain-result-types) · [UouoSupplyChainProcurementExecution](../../packages/account/uouowork-account/README.md#supply-chain-result-types) · [UouoSupplyChainProcurementProposal](../../packages/account/uouowork-account/README.md#supply-chain-result-types) · [UouoSupplyChainRecordSummary](../../packages/account/uouowork-account/README.md#supply-chain-result-types) · [UouoSupplyChainTransferExecution](../../packages/account/uouowork-account/README.md#supply-chain-result-types) · [UouoSupplyChainTransferProposal](../../packages/account/uouowork-account/README.md#supply-chain-result-types)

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

The account Service Definition exposes getState, getProfile, getBalance, getNotifications, getNotificationContent, reportNotificationEvent, startSignIn, cancelSignIn, signOut, watch, and Host-only resolveRequestCredential, registerRunningTaskReport, and getPlatformSession. The platform provider implements it with an AuthorizationFlow and a private GrantRecord. AccountView distinguishes stored presence from server validation; attempt IDs bind cancellation to one local flow. AccountUpdate carries a complete AccountView in state and a type of snapshot for initial or progress updates, or credentials-changed for credential writes and removal. Pending credential changes take priority over progress updates. See [the account package](../../packages/account/deepseek-account/README.md).

`AccountClientMetadata` carries `version` from the caller’s `DSH_CLIENT_VERSION`, its active UI `locale`, and `timezoneOffsetSeconds` sampled when the operation begins. The offset is local time minus UTC in seconds: UTC+8 is `28800`. It contains no credentials. Login attempts retain their initiating metadata through exchange and cancellation; sign-out retains its metadata for revocation retries.
