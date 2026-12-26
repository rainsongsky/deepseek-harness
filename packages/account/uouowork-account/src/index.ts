/** Host-owned Uouo Work login, tenant selection, profile photos, and bearer-backed model calls. */

import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { dirname } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-client-remote-connection'
import type {} from '@deepseek-ai/dsh-api-remote-access'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-workspace'
import type { WorkspaceOwnerId, WorkspaceOwnerTenantId } from '@deepseek-ai/dsh-workspace/types'
import { credentialKey, credentialKeyId, credentialKeyScope } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-credentials'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { WebAuthRequest } from '@deepseek-ai/dsh-host-webserver'
import type RemoteConnection from '@deepseek-ai/dsh-client-remote-connection'
import type { BrowserLoginProvider } from '@deepseek-ai/dsh-client-remote-connection'
import { principalOf } from '@deepseek-ai/dsh-typert-protocol'
import type { RemoteAccessBinding } from '@deepseek-ai/dsh-api-remote-access'
import type { PrincipalMap } from '@deepseek-ai/dsh-typert-protocol'
import type { PeerScope } from '@deepseek-ai/dsh-client-connection'
import type { Session, SessionId } from '@deepseek-ai/dsh-session'
import type { KvTable } from '@deepseek-ai/dsh-storage-domain'
import { RemoteError, TypertRemoteService, Remote } from '@deepseek-ai/dsh-typert-protocol'
import Schema from '@deepseek-ai/schemastery'
import { z, type ZodType } from 'zod'
import { UouoAccountError } from './error.ts'
import { accountAvatarDomainSpec, avatarDataUrlSchema } from './avatar-storage.ts'
import { LAST_LOGIN_EMAIL_KEY, loginHintDomainSpec, loginHintEmailSchema } from './login-hint-storage.ts'
import {
  authorizationToken, bearerHeaders, capabilityCatalogSchema, capabilityEnvelopeSchema, completionSchema,
  accountPreferencesEnvelopeSchema, accountPreferencesPatchSchema, avatarEnvelopeSchema, completionValue, encodeApiBody, exchangeSchema,
  activeHostEnvelopeSchema, hostConnectionEnvelopeSchema, hostDirectoryEnvelopeSchema, hostLinkChallengeEnvelopeSchema,
  officeSessionHandoffEnvelopeSchema,
  DIRECT_EXECUTABLE_CAPABILITY_IDS, DIRECT_HARNESS_CONFIRMATION_CAPABILITY_IDS,
  DIRECT_HUMAN_APPROVAL_CAPABILITY_IDS, DIRECT_WRITE_CAPABILITY_IDS,
  discardTaskMessageEventStream, errorName, isLoopback, modelCatalogSchema, normalizeCapabilityId, parseCapabilityResult, platformErrorCode,
  supplyChainDecisionEnvelopeSchema, supplyChainFactsEnvelopeSchema, supplyChainRecordsEnvelopeSchema,
  supplyChainRecordCreateEnvelopeSchema,
  supplyChainTransferProposalEnvelopeSchema, supplyChainProcurementProposalEnvelopeSchema, taskHandoffEnvelopeSchema,
  supplyChainTransferExecutionEnvelopeSchema, supplyChainProcurementExecutionEnvelopeSchema,
  supplyChainExecutionReceiptEnvelopeSchema,
  resolveOrigin, revokeSchema, sameSecret, taskMessageIdempotencyKey, tenantListSchema, writeCallback,
  writeDesktopAuthorizationCallback, writeSuccessfulCallback,
  type CallbackErrorPageOptions,
} from './protocol.ts'
import type {
  UouoAccountScopeId, UouoAccountSnapshot, UouoAccountUpdate, UouoCapability, UouoCapabilityCatalog, UouoCapabilityResult,
  UouoCompletion, UouoCompletionRequest, UouoLoginAttemptId, UouoLoginRequest, UouoModelCatalog,
  UouoAccountPreferences, UouoTenant, UouoTenantId, UouoUser, UouoUserId, UouoLogoutResult,
  UouoHostConnection, UouoHostConnectionId, UouoHostDirectory, UouoHostLinkChallenge,
  UouoAgentTaskSummary, UouoTaskDomain, UouoSupplyChainDecisionSummary, UouoSupplyChainFacts,
  UouoSupplyChainRecordSummary, UouoSupplyChainTransferProposal, UouoSupplyChainTransferExecution,
  UouoSupplyChainProcurementProposal, UouoSupplyChainProcurementExecution, UouoSupplyChainExecutionReceipt,
  UouoOfficeSessionHandoff,
} from './types.ts'
import { sessionTenantDomainSpec } from './session-tenants.ts'
import type { UouoSessionTenantBinding } from './session-tenants.ts'
import {
  OWN_SESSION_ROLE, OWN_SESSION_WORKSPACE_FILES_ROLE, OWN_WORKSPACE_ROLE,
  OWNER_USER_ACCOUNT_SCOPE_ROLE, OWNER_USER_GLOBAL_ROLE,
  USER_ACCOUNT_SCOPE_ROLE, USER_GLOBAL_ROLE,
  USER_TENANT_GLOBAL_ROLE,
  uouoworkAccountScopeId, workspaceBindingsForTenant, workspaceFilesCondition,
} from './access-roles.ts'

export { UouoAccountError } from './error.ts'
export type * from './types.ts'

function avatarRemoteFailure(error: unknown, operation: 'read' | 'write'): RemoteError {
  const accountError = error instanceof UouoAccountError ? error : undefined
  const message = accountError?.message ?? (operation === 'read'
    ? 'Uouo Work could not read the profile photo.'
    : 'Uouo Work could not update the profile photo.')
  return new RemoteError('uouowork-account/avatar-failed', message, {
    operation, reason: accountError?.code ?? 'UOUO_API_FAILED',
  }, { cause: error })
}

declare module '@deepseek-ai/cordis' {
  interface Context { uouoAccount: UouoWorkAccount }
  interface Events {
    /** A Uouo Platform session was removed and all calls using it were aborted. @mode emit */
    'uouo-account/signed-out'(): void
    /**
     * The default tenant for future Sessions changed.
     * @param tenantId - new tenant, or null after sign-out.
     * @mode emit
     */
    'uouo-account/tenant-changed'(tenantId: UouoTenantId | null): void
  }
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface PrincipalMap {
    /** Authenticated Uouo Work user represented by a signed browser cookie. */
    'uouowork-user': { readonly kind: 'uouowork-user'; readonly userId: UouoUserId }
  }
}

const CALLBACK_PATH = '/uouo/oauth/callback'
const BROWSER_LOGIN_PATH = '/uouo/oauth/start'
const CANCEL_PATH = '/uouo/oauth/cancel'
const WEB_AGENT_QUERY_KEYS = ['dsh_client', 'dsh_surface', 'tenant_id'] as const
const WEB_AGENT_TENANT_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu
const storedSessionSchema = z.object({
  version: z.literal(1), origin: z.url(), token: z.string().min(1), expiresAt: z.number().int().positive(),
  user: z.object({
    id: z.string().min(1), email: z.string(), name: z.string(), matrixUsername: z.string().optional(),
  }).strict(),
  tenants: z.array(z.object({
    tenantId: z.uuid(), name: z.string(), tenantSlug: z.string().optional(), role: z.string().optional(),
    status: z.literal('active'),
  }).strict()),
  activeTenantId: z.uuid().nullable(),
}).strict()
type StoredLoginSession = z.infer<typeof storedSessionSchema>
const browserLoginProvider: BrowserLoginProvider = {
  id: 'uouowork',
  path: BROWSER_LOGIN_PATH,
  label: { en: 'Sign in with Uouo Work', zh: '使用 Uouo Work 登录' },
  autoStartQuery: { dsh_client: '1', dsh_surface: 'web' },
  forwardQuery: [...WEB_AGENT_QUERY_KEYS],
}
/** Model route alias resolved to the selected tenant's default model. */
export const UOUO_TENANT_DEFAULT_MODEL_ID = '__tenant_default__'

function callbackReturnUrl(redirectUri: string): string {
  const url = new URL(redirectUri)
  const basePath = url.pathname.slice(0, -CALLBACK_PATH.length).replace(/\/+$/u, '')
  url.pathname = basePath === '' ? '/' : `${basePath}/`
  url.search = ''
  url.hash = ''
  return url.href
}

function webAgentLaunch(url: URL): boolean {
  const allowed = new Set<string>(WEB_AGENT_QUERY_KEYS)
  if ([...url.searchParams.keys()].some(key => !allowed.has(key))) return false
  const client = url.searchParams.getAll('dsh_client')
  const surface = url.searchParams.getAll('dsh_surface')
  const tenants = url.searchParams.getAll('tenant_id')
  return client.length === 1 && client[0] === '1' && surface.length === 1 && surface[0] === 'web'
    && tenants.length <= 1 && (tenants.length === 0 || WEB_AGENT_TENANT_PATTERN.test(tenants[0] ?? ''))
}

function requestedWebAgentTenant(url: URL): UouoTenantId | undefined {
  const tenants = url.searchParams.getAll('tenant_id')
  const tenantId = tenants[0]
  return tenants.length === 1 && tenantId !== undefined && WEB_AGENT_TENANT_PATTERN.test(tenantId)
    ? brandString<UouoTenantId>(tenantId) : undefined
}

/** Parse the server's Retry-After header into a finite positive delay. */
function retryAfterMs(value: string | null): number | undefined {
  if (value === null) return undefined
  const delay = /^\d+(?:\.\d+)?$/u.test(value) ? Number(value) * 1_000 : Date.parse(value) - Date.now()
  return Number.isFinite(delay) && delay > 0 ? delay : undefined
}

/** Select the Uouo Work API defaults used by an unpackaged Desktop development Host. */
const desktopDevelopment = process.env['DSH_DESKTOP_DEV_APP'] === '1'
const defaultUouoOrigin = desktopDevelopment ? 'https://dev.uouo.work' : 'https://app.uouo.work'
const defaultApiPathPrefix = desktopDevelopment ? '/platform-api' : ''

/** Deployment origin and deadline for the Uouo Work Platform API. */
export interface Config {
  /** HTTPS Uouo Work origin hosting the authorize page and API; defaults to production, while dev/test deployments use `https://dev.uouo.work`. */
  uouoOrigin?: string
  /** Advertised Web root used to build the OAuth callback URI; omitted for Desktop's loopback callback. */
  callbackBaseUrl?: string
  /** Render the Desktop client handoff prompt after exchanging an OAuth code, even when `callbackBaseUrl` is set. */
  desktopCallback?: boolean
  /** Path prefix for Platform API requests behind a local proxy; Office navigation uses the configured origin root. */
  apiPathPrefix?: string
  /** Permit HTTP only for a loopback development origin. */
  allowLoopbackHttp?: boolean
  /** Deadline for each Platform request. */
  requestTimeoutMs?: number
  /** How long a tenant model catalog stays reusable across Sessions; zero disables successful catalog caching. */
  modelCatalogCacheTtlMs?: number
}

/** Validated service configuration. */
const Config = Schema.object({
  uouoOrigin: Schema.string().default(defaultUouoOrigin),
  callbackBaseUrl: Schema.string(),
  desktopCallback: Schema.boolean(),
  apiPathPrefix: Schema.string().pattern(/^(?:\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*)?$/u).default(defaultApiPathPrefix),
  allowLoopbackHttp: Schema.boolean().default(false),
  requestTimeoutMs: Schema.number().min(1).max(120_000).default(30_000),
  modelCatalogCacheTtlMs: Schema.number().min(0).max(300_000).step(1).default(30_000),
})

interface LoginAttempt {
  readonly id: UouoLoginAttemptId
  readonly state: string
  readonly verifier: string
  readonly redirectUri: string
  readonly purpose: 'account' | 'browser' | 'reauthentication'
  readonly accountKey: string
  readonly browserReturnUrl: string | undefined
  userId?: UouoUserId
  readonly controller: AbortController
  phase: 'waiting' | 'exchanging' | 'failed'
  message?: string
}

interface AccountState {
  readonly key: string
  readonly userId: UouoUserId | undefined
  session: LoginSession | undefined
  tenants: UouoTenant[]
  activeTenantId: UouoTenantId | null
  activeAttemptState: string | undefined
  loginStartPending: boolean
  readonly listeners: Set<() => void>
  readonly activeCalls: Set<AbortController>
  readonly modelCatalogCache: Map<UouoTenantId, CachedModelCatalog>
  readonly modelCatalogRetryAt: Map<UouoTenantId, number>
  readonly modelCatalogLoads: Map<UouoTenantId, Promise<UouoModelCatalog>>
  preferenceWriteTail: Promise<void>
  credentialWriteTail: Promise<void>
  lifetime: AbortController
  expiryTimer: NodeJS.Timeout | undefined
  loginAt: number
}

const OWNER_ACCOUNT_KEY = 'owner'

function createAccountState(key: string, userId: UouoUserId | undefined): AccountState {
  return {
    key, userId, session: undefined, tenants: [], activeTenantId: null, activeAttemptState: undefined,
    loginStartPending: false, listeners: new Set(), activeCalls: new Set(), modelCatalogCache: new Map(),
    modelCatalogRetryAt: new Map(), modelCatalogLoads: new Map(), preferenceWriteTail: Promise.resolve(),
    credentialWriteTail: Promise.resolve(), lifetime: new AbortController(), expiryTimer: undefined, loginAt: 0,
  }
}

function accountKeyForUser(userId: UouoUserId): string {
  return `user:${userId}`
}

function userIdFromAccountKey(key: string): UouoUserId | undefined {
  return key.startsWith('user:') ? brandString<UouoUserId>(key.slice('user:'.length)) : undefined
}

function loginHintKeyForUser(userId: UouoUserId): string {
  return `user:${createHash('sha256').update(userId).digest('hex')}`
}

function sessionAccount<This extends UouoWorkAccount, Args extends [SessionId, ...unknown[]], Result>(
  method: (this: This, ...args: Args) => Promise<Result>,
  _context: ClassMethodDecoratorContext<This, (this: This, ...args: Args) => Promise<Result>>,
): (this: This, ...args: Args) => Promise<Result> {
  return function (this: This, ...args: Args): Promise<Result> {
    const [sessionId] = args
    return this.withSessionAccount(sessionId, () => method.apply(this, args))
  }
}

function hasLoginAttempt(attempt: LoginAttempt | undefined): boolean {
  return attempt !== undefined
}

/** Whether a live top-level Session has no conversation surface and can follow a newly selected tenant. */
function isUnstartedTopLevelSession(session: Session): boolean {
  return session.header.parentSession === undefined && session.surface.nodes.length === 0
}

interface LoginSession {
  readonly token: string
  readonly expiresAt: number
  readonly user: UouoUser
}

interface CachedModelCatalog {
  readonly catalog: UouoModelCatalog
  readonly expiresAt: number
}

/**
 * Keeps the Platform bearer in Host memory and the Host credential store, synchronizes Matrix profile photos,
 * and binds task Sessions to a tenant. An unstarted top-level Session follows the active tenant until its first conversation content.
 */
export class UouoWorkAccount extends TypertRemoteService {
  static inject = [
    'agents', 'webServer', 'storageDomain', 'sessions', 'credentials', 'remoteAccess', 'connection', 'workspaceRegistry',
  ]
  static Config = Config

  private readonly origin: string
  private readonly apiPathPrefix: string
  private readonly requestTimeout: number
  private readonly modelCatalogCacheTtl: number
  private readonly callbackBaseUrl: string | undefined
  private readonly desktopCallback: boolean
  private readonly ownerSessionCredentialKey: ReturnType<typeof credentialKey>
  private readonly originKey: string
  private readonly states = new Map<string, AccountState>()
  private readonly accountScope = new AsyncLocalStorage<string>()
  private readonly loginAttempts = new Map<string, LoginAttempt>()
  private preferenceScope: { readonly userId: string; readonly tenantId: string | null; readonly origin: string } | undefined
  private get sessionCredentialKey(): ReturnType<typeof credentialKey> { return this.credentialKeyForState(this.currentState()) }
  private get attempt(): LoginAttempt | undefined {
    const state = this.currentState()
    return state.activeAttemptState === undefined ? undefined : this.loginAttempts.get(state.activeAttemptState)
  }
  private set attempt(attempt: LoginAttempt | undefined) {
    const state = this.currentState()
    if (attempt === undefined) {
      if (state.activeAttemptState !== undefined) this.loginAttempts.delete(state.activeAttemptState)
      state.activeAttemptState = undefined
    } else {
      state.activeAttemptState = attempt.state
      this.loginAttempts.set(attempt.state, attempt)
    }
  }
  private get session(): LoginSession | undefined { return this.currentState().session }
  private set session(session: LoginSession | undefined) { this.currentState().session = session }
  private get tenants(): UouoTenant[] { return this.currentState().tenants }
  private set tenants(tenants: UouoTenant[]) { this.currentState().tenants = tenants }
  private get activeTenantId(): UouoTenantId | null { return this.currentState().activeTenantId }
  private set activeTenantId(tenantId: UouoTenantId | null) { this.currentState().activeTenantId = tenantId }
  private readonly sessionTenants = new Map<SessionId, UouoSessionTenantBinding>()
  private readonly bindingWrites = new Map<SessionId, Promise<void>>()
  private readonly unboundBindingClaims = new Map<SessionId, Promise<void>>()
  private readonly modelSelectionBindingClaims = new Map<SessionId, Promise<boolean>>()
  private readonly bindingFailures = new Set<SessionId>()
  private readonly bindingTableReady: Promise<KvTable<SessionId, UouoSessionTenantBinding>>
  private readonly sessionCatalogReady: Promise<void>
  private readonly avatarTableReady: Promise<KvTable<UouoUserId, string> | null>
  private readonly loginHintTableReady: Promise<KvTable<string, string>>
  private remoteConnection: RemoteConnection | undefined
  private get loginStartPending(): boolean { return this.currentState().loginStartPending }
  private set loginStartPending(value: boolean) { this.currentState().loginStartPending = value }
  private get listeners(): Set<() => void> { return this.currentState().listeners }
  private get activeCalls(): Set<AbortController> { return this.currentState().activeCalls }
  private get modelCatalogCache(): Map<UouoTenantId, CachedModelCatalog> { return this.currentState().modelCatalogCache }
  private get modelCatalogRetryAt(): Map<UouoTenantId, number> { return this.currentState().modelCatalogRetryAt }
  private get modelCatalogLoads(): Map<UouoTenantId, Promise<UouoModelCatalog>> { return this.currentState().modelCatalogLoads }
  private get preferenceWriteTail(): Promise<void> { return this.currentState().preferenceWriteTail }
  private set preferenceWriteTail(value: Promise<void>) { this.currentState().preferenceWriteTail = value }
  private get credentialWriteTail(): Promise<void> { return this.currentState().credentialWriteTail }
  private set credentialWriteTail(value: Promise<void>) { this.currentState().credentialWriteTail = value }
  private get lifetime(): AbortController { return this.currentState().lifetime }
  private set lifetime(value: AbortController) { this.currentState().lifetime = value }
  private get expiryTimer(): NodeJS.Timeout | undefined { return this.currentState().expiryTimer }
  private set expiryTimer(value: NodeJS.Timeout | undefined) { this.currentState().expiryTimer = value }
  private get loginAt(): number { return this.currentState().loginAt }
  private set loginAt(value: number) { this.currentState().loginAt = value }
  private closed = false

  /** Resolve the active tenant for one authenticated account without using caller-supplied tenant data.
   * @param userId - verified Uouo Work account identifier from the Remote principal.
   * @returns the current tenant and this account's issuing origin, or undefined when signed out or tenantless.
   */
  activeTenantForUser(userId: string): { readonly tenantId: UouoTenantId; readonly origin: string } | undefined {
    const state = this.states.get(accountKeyForUser(brandString<UouoUserId>(userId)))
    const tenantId = state?.activeTenantId
    if (state?.session?.user.id !== userId || tenantId === null || tenantId === undefined
      || !state.tenants.some(tenant => tenant.tenantId === tenantId)) return undefined
    return { tenantId, origin: this.origin }
  }

  /**
   * Resolve the legacy tenant of ownerless Host Workspaces for one active tenant.
   * @param tenantId - active Uouo tenant id.
   * @returns Workspace ids whose earliest bound Session belongs to the tenant.
   */
  ownerLegacyWorkspaceIds(tenantId: string): readonly string[] {
    return this.ctx.workspaceRegistry.list()
      .filter(workspace => workspace.ownerUserId === undefined && workspace.ownerTenantId === undefined
        && workspace.ownerOrigin === undefined
        && this.legacyOwnerWorkspaceTenantOf(workspace.sessionIds) === tenantId)
      .map(workspace => workspace.id as string)
  }

  /**
   * Resolve the stored owning Uouo account and tenant of one bound Session.
   * @param sessionId - Session identity.
   * @returns stored owner tuple, or undefined when the Session has no tenant binding.
   */
  sessionOwnerScope(sessionId: SessionId): { readonly userId: string; readonly tenantId: string; readonly origin: string } | undefined {
    const binding = this.sessionTenants.get(sessionId)
    if (binding === undefined || binding.userId.length === 0
      || binding.tenantId.length === 0 || binding.origin.length === 0) return undefined
    return { userId: binding.userId, tenantId: binding.tenantId, origin: binding.origin }
  }

  private legacyOwnerWorkspaceTenantOf(sessionIds: readonly SessionId[]): string | undefined {
    let earliest: UouoSessionTenantBinding | undefined
    for (const sessionId of sessionIds) {
      const binding = this.sessionTenants.get(sessionId)
      if (binding?.tenantId === undefined) continue
      if (earliest === undefined || binding.createdAt < earliest.createdAt) earliest = binding
    }
    return earliest?.tenantId
  }

  /**
   * Resolve the signed-in Host owner account's Uouo identity and active tenant.
   * @returns the signed-in user, active tenant or null when tenantless, and issuing origin; undefined before any Uouo sign-in.
   */
  activeOwnerScope(): { readonly userId: UouoUserId; readonly tenantId: UouoTenantId | null; readonly origin: string } | undefined {
    const state = this.states.get(OWNER_ACCOUNT_KEY)
    if (state?.session === undefined) return undefined
    const tenantId = state.activeTenantId
    const active = tenantId !== null && state.tenants.some(tenant => tenant.tenantId === tenantId) ? tenantId : null
    return { userId: state.session.user.id, tenantId: active, origin: this.origin }
  }

  /**
   * Resolve the account and tenant of the most recent account-scope transition for scoped preferences.
   * @returns the last active user, tenant or null, and issuing origin; undefined before any sign-in selects a tenant.
   */
  activeSettingsScope(): { readonly userId: string; readonly tenantId: string | null; readonly origin: string } | undefined {
    return this.preferenceScope
  }

  /** Whether the Host call acts for the signed-in Host owner account, including its Uouo browser login. */
  private legacyOwnerAccount(): boolean {
    const principal = principalOf(this.ctx.invocation)
    const owner = this.activeOwnerScope()
    if (owner === undefined || owner.origin !== this.origin) return false
    if (principal === undefined) {
      if (this.currentOwnerKind() === 'owner') return true
      const userId = this.currentState().userId
      return userId !== undefined && owner.userId === userId
    }
    return principal.kind === 'uouowork-user' && owner.userId === principal.userId
  }

  /** Whether one Session belongs to the legacy Host Workspace accessible to the current owner identity. */
  private legacyOwnerSessionFor(sessionId: SessionId): boolean {
    return this.legacyOwnerAccount() && this.isLegacyOwnerWorkspaceSession(sessionId)
  }

  /** @param ctx - Host context providing the local callback server. @param config - Uouo Work deployment options. */
  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'uouoAccount', { namespace: 'uouoworkAccount' })
    const resolved = Config(config)
    this.origin = resolveOrigin(resolved.uouoOrigin, resolved.allowLoopbackHttp)
    this.apiPathPrefix = resolved.apiPathPrefix
    this.requestTimeout = resolved.requestTimeoutMs
    this.modelCatalogCacheTtl = resolved.modelCatalogCacheTtlMs
    this.callbackBaseUrl = resolved.callbackBaseUrl
    this.desktopCallback = resolved.desktopCallback ?? resolved.callbackBaseUrl === undefined
    this.originKey = createHash('sha256').update(this.origin).digest('hex')
    this.ownerSessionCredentialKey = credentialKey('uouowork-account', `session-${this.originKey}`)
    this.states.set(OWNER_ACCOUNT_KEY, createAccountState(OWNER_ACCOUNT_KEY, undefined))
    const bindingDomainReady = ctx.storageDomain.open(sessionTenantDomainSpec)
    this.bindingTableReady = bindingDomainReady.then(domain => domain.table('sessions'))
    this.sessionCatalogReady = Promise.resolve().then(() => this.restoreStoredSession())
    ctx.effect(async () => {
      const domain = await bindingDomainReady
      return async () => { await domain.close() }
    }, 'uouowork-account: Session tenant storage')
    const avatarDomainReady = ctx.storageDomain.open(accountAvatarDomainSpec).catch((error: unknown) => {
      this.ctx.logger.warn(`uouowork-account: legacy profile photo storage could not be opened (${errorName(error)})`)
      return null
    })
    this.avatarTableReady = avatarDomainReady.then(domain => domain === null ? null : domain.table('avatars')).catch((error: unknown) => {
      this.ctx.logger.warn(`uouowork-account: legacy profile photo table could not be opened (${errorName(error)})`)
      return null
    })
    ctx.effect(async () => {
      const domain = await avatarDomainReady
      return async () => { if (domain !== null) await domain.close() }
    }, 'uouowork-account: legacy profile photo cleanup')
    const loginHintDomainReady = ctx.storageDomain.open(loginHintDomainSpec)
    this.loginHintTableReady = loginHintDomainReady.then(domain => domain.table('emails'))
    ctx.effect(async () => {
      const domain = await loginHintDomainReady
      return async () => { await domain.close() }
    }, 'uouowork-account: login email hint storage')

    ctx.effect(() => ctx.webServer.register({
      kind: 'exact', path: CALLBACK_PATH, auth: 'anonymous',
      handler: (request, response) => this.handleCallback(request, response),
    }), 'uouowork-account: OAuth callback')
    ctx.effect(() => ctx.webServer.register({
      kind: 'exact', path: CANCEL_PATH, auth: 'anonymous',
      handler: (request, response) => { void this.handleCancel(request, response) },
    }), 'uouowork-account: OAuth cancel')
    // The one-time callback is the only cross-site top-level navigation admitted by this service.
    ctx.on('webserver/authorize', (request, policy) => {
      if (policy !== 'anonymous') return
      if (request.url.pathname === CALLBACK_PATH) return this.admitOAuthCallback(request)
      if (request.url.pathname === BROWSER_LOGIN_PATH) return this.admitBrowserLoginStart(request)
    }, { global: true, prepend: true })
    ctx.inject(['remoteConnection', 'webServer', 'connection'], (remoteCtx) => {
      this.remoteConnection = remoteCtx.remoteConnection
      remoteCtx.effect(() => {
        const unregisterProvider = remoteCtx.remoteConnection.registerLoginProvider(browserLoginProvider)
        const unregisterPrincipal = remoteCtx.remoteConnection.registerPrincipalProvider('uouowork-user', (subject): PeerScope => {
          if (subject.length === 0) throw this.signedOutError()
          const userId = brandString<UouoUserId>(subject)
          return remoteCtx.connection.createPeer({ principal: { kind: 'uouowork-user', userId } })
        })
        const unregisterRoute = remoteCtx.webServer.register({
          kind: 'exact', path: BROWSER_LOGIN_PATH, auth: 'anonymous',
          handler: (request, response) => { void this.handleBrowserLoginStart(request, response) },
        })
        return () => {
          unregisterRoute()
          unregisterPrincipal()
          unregisterProvider()
          if (this.remoteConnection === remoteCtx.remoteConnection) this.remoteConnection = undefined
        }
      }, 'uouowork-account: browser login entry')
    })
    ctx.effect(() => ctx.remoteAccess.registerPolicy('uouowork-user', {
      bindings: principal => this.bindingsForUser(principal),
      requiredResources: principal => this.requiredResourcesForUser(principal.userId),
    }), 'uouowork-account: per-user and tenant Remote access')
    ctx.on('session/created', (session) =>{  this.bindNewSession(session) })
    ctx.on('session/disposed', (session) =>{  this.releaseSessionBinding(session) })
    const withAccountKey = this.withAccountKey.bind(this)
    const sessionVisibleInActiveTenant = this.sessionVisibleInActiveTenant.bind(this)
    ctx.effect(() => ctx.on('api-session/list-visible', function (this: unknown, sessionId: SessionId, next: () => boolean) {
      // The waterfall dispatches with the calling Context as `this`; the listener's
      // lexical `this` would otherwise be the registration Context (no Remote principal).
      const caller = this as Context | null
      let invocation: Parameters<typeof principalOf>[0]
      try {
        invocation = caller?.invocation
      } catch {
        invocation = undefined
      }
      const principal = principalOf(invocation)
      const accountKey = principal?.kind === 'uouowork-user'
        ? accountKeyForUser(principal.userId)
        : OWNER_ACCOUNT_KEY
      return withAccountKey(accountKey, () => sessionVisibleInActiveTenant(sessionId)) ? next() : false
    }), 'uouowork-account: tenant-scoped Session catalog')
    ctx.effect(() => this.sessionCatalogReady.then(() => () => {
      this.closed = true
      for (const attempt of [...this.loginAttempts.values()]) this.cancelAttempt(attempt)
      for (const state of this.states.values()) {
        this.withAccountKey(state.key, () => {
          this.clearLocalSession()
          this.changed()
        })
      }
    }), 'uouowork-account: session lifetime')
  }

  /**
   * Wait for restored account credentials and durable Session bindings before building account-scoped catalogs.
   * @returns completion of initial account and Session ownership restoration.
   */
  waitForSessionCatalogReady(): Promise<void> {
    return this.sessionCatalogReady
  }

  private currentAccountKey(): string {
    const scoped = this.accountScope.getStore()
    if (scoped !== undefined) return scoped
    const principal = principalOf(this.ctx.invocation)
    if (principal === undefined) return OWNER_ACCOUNT_KEY
    if (principal.kind === 'uouowork-user') return accountKeyForUser(principal.userId)
    throw new UouoAccountError('This Remote identity cannot use a Uouo Work account.', 'UOUO_SIGN_IN_REQUIRED')
  }

  private currentState(): AccountState {
    const key = this.currentAccountKey()
    let state = this.states.get(key)
    if (state === undefined) {
      const userId = userIdFromAccountKey(key)
      if (userId === undefined) throw new UouoAccountError('This Remote identity cannot use a Uouo Work account.', 'UOUO_SIGN_IN_REQUIRED')
      state = createAccountState(key, userId)
      this.states.set(key, state)
    }
    return state
  }

  private withAccountKey<T>(key: string, run: () => T): T {
    return this.accountScope.run(key, run)
  }

  /** Run a Session operation under the owner recorded by its durable tenant binding.
   * @param sessionId - Session whose stored owner and tenant select the account.
   * @param run - operation that reads the selected account state.
   * @returns the operation result after it settles under that account.
   * @throws when the Session binding, account grant, or deployment origin does not match.
   */
  async withSessionAccount<T>(sessionId: SessionId, run: () => Promise<T>): Promise<T> {
    const binding = await this.storedBindingFor(sessionId)
    const principal = principalOf(this.ctx.invocation)
    if (binding === undefined && this.ctx.invocation === undefined) throw this.unboundSessionError()
    let key: string
    const legacyOwnerSession = this.legacyOwnerSessionFor(sessionId)
    if (principal === undefined) {
      key = binding === undefined
        ? (legacyOwnerSession ? OWNER_ACCOUNT_KEY : this.currentAccountKey())
        : binding.ownerKind === undefined || binding.ownerKind === 'owner'
          ? OWNER_ACCOUNT_KEY : accountKeyForUser(binding.userId)
    } else if (principal.kind === 'uouowork-user') {
      key = accountKeyForUser(principal.userId)
    } else {
      throw this.unboundSessionError()
    }
    const session = this.withAccountKey(key, () => this.currentState().session)
    if (session === undefined) throw this.signedOutError()
    if (binding !== undefined && !legacyOwnerSession) {
      const ownerSession = key === OWNER_ACCOUNT_KEY
      if (!(ownerSession
        ? binding.ownerKind === undefined || binding.ownerKind === 'owner' || binding.ownerKind === 'uouowork-user'
        : binding.ownerKind === 'uouowork-user')
        || binding.userId !== session.user.id || binding.origin !== this.origin) {
        throw this.unboundSessionError()
      }
    } else if (binding === undefined) {
      const live = this.ctx.sessions.get(sessionId)
      if (live === undefined || live.header.createdAt <= this.withAccountKey(key, () => this.currentState().loginAt)) {
        throw this.unboundSessionError()
      }
    }
    return this.withAccountKey(key, run)
  }

  /**
   * Bind a new top-level Session to the principal on the current Host call.
   * @param sessionId - live Session just created by the calling Host handler.
   * @returns resolution after the binding is durable. An owner Session remains unbound when no Uouo account or tenant is selected.
   * @throws when a Uouo user has no active account or tenant, the Session is not new and top-level,
   * or an existing binding belongs to another account.
   */
  async bindSessionForCurrentAccount(sessionId: SessionId): Promise<void> {
    const invocation = this.ctx.invocation
    const principal = principalOf(invocation)
    let key: string
    if (principal === undefined) {
      if (invocation !== undefined && invocation.peer.principal.kind !== 'owner') throw this.unboundSessionError()
      key = OWNER_ACCOUNT_KEY
    } else if (principal.kind === 'uouowork-user') {
      key = accountKeyForUser(principal.userId)
    } else {
      throw this.unboundSessionError()
    }
    try {
      await this.withAccountKey(key, async () => {
        const session = this.ctx.sessions.get(sessionId)
        if (session === undefined) throw this.unboundSessionError()
        const binding = await this.storedBindingFor(sessionId)
        if (binding !== undefined) {
          if (!this.bindingMatchesCurrentAccount(binding, this.isLegacyOwnerWorkspaceSession(sessionId))) {
            throw this.unboundSessionError()
          }
          this.sessionTenants.set(sessionId, binding)
          if (binding.ownerKind === 'uouowork-user') {
            this.invalidateUserAccess(binding.userId)
            this.notifyWorkspaceAccessScopeChanged()
          }
          return
        }
        if (session.header.parentSession !== undefined) throw this.unboundSessionError()
        if (this.session === undefined && this.currentOwnerKind() === 'owner') return
        const account = this.requireSession()
        const tenantId = this.activeTenantId
        if (tenantId === null) {
          if (this.currentOwnerKind() === 'owner') return
          throw new UouoAccountError('Select a Uouo Work tenant before creating a tenant-bound Session.', 'UOUO_TENANT_UNAVAILABLE')
        }
        this.persistSessionBinding(session, {
          userId: account.user.id,
          ownerKind: this.currentOwnerKind(),
          tenantId,
          origin: this.origin,
          createdAt: session.header.createdAt,
        })
        await this.awaitBindingWrite(sessionId)
      })
    } catch (error: unknown) {
      if (error instanceof UouoAccountError && error.code === 'UOUO_SESSION_UNBOUND') {
        throw new RemoteError('session/account-unbound', error.message, {}, { cause: error })
      }
      throw error
    }
  }

  private credentialKeyForState(state: AccountState): ReturnType<typeof credentialKey> {
    if (state.userId === undefined) return this.ownerSessionCredentialKey
    const userKey = createHash('sha256').update(state.userId).digest('hex')
    return credentialKey('uouowork-account', `session-${this.originKey}-${userKey}`)
  }

  private bindingsForUser(principal: PrincipalMap['uouowork-user']): readonly RemoteAccessBinding[] {
    const bindings: RemoteAccessBinding[] = [{ role: USER_GLOBAL_ROLE, resource: { kind: 'global' } }]
    const tenant = this.activeTenantForUser(principal.userId)
    if (tenant === undefined) return bindings
    bindings.push({ role: USER_TENANT_GLOBAL_ROLE, resource: { kind: 'global' } })
    bindings.push({
      role: USER_ACCOUNT_SCOPE_ROLE,
      resource: { kind: 'uouoworkAccountScope', id: uouoworkAccountScopeId(principal.userId, tenant.tenantId, tenant.origin) },
    })
    const ownedWorkspaces = this.ctx.workspaceRegistry.list()
    bindings.push(...workspaceBindingsForTenant(
      ownedWorkspaces,
      brandString<WorkspaceOwnerId>(principal.userId),
      brandString<WorkspaceOwnerTenantId>(tenant.tenantId),
      tenant.origin,
    ))
    const ownedRoots = ownedWorkspaces
      .filter(workspace => workspace.ownerUserId === brandString<WorkspaceOwnerId>(principal.userId)
        && workspace.ownerTenantId === brandString<WorkspaceOwnerTenantId>(tenant.tenantId)
        && workspace.ownerOrigin === tenant.origin)
      .flatMap(workspace => [workspace.path, dirname(workspace.path)])
    const filesCondition = workspaceFilesCondition(ownedRoots)
    const seenSessions = new Set<string>()
    const addSessionBindings = (sessionId: SessionId): void => {
      bindings.push({ role: OWN_SESSION_ROLE, resource: { kind: 'session', id: sessionId } })
      bindings.push({
        role: OWN_SESSION_WORKSPACE_FILES_ROLE,
        resource: { kind: 'session', id: sessionId },
        condition: filesCondition,
      })
    }
    const owner = this.activeOwnerScope()
    if (owner !== undefined && owner.userId === principal.userId && owner.origin === tenant.origin) {
      bindings.push({ role: OWNER_USER_GLOBAL_ROLE, resource: { kind: 'global' } })
      bindings.push({
        role: OWNER_USER_ACCOUNT_SCOPE_ROLE,
        resource: {
          kind: 'uouoworkAccountScope',
          id: uouoworkAccountScopeId(principal.userId, tenant.tenantId, tenant.origin),
        },
      })
      const legacyIds = new Set(this.ownerLegacyWorkspaceIds(tenant.tenantId))
      for (const workspace of ownedWorkspaces) {
        if (!legacyIds.has(workspace.id)) continue
        bindings.push({ role: OWN_WORKSPACE_ROLE, resource: { kind: 'workspace', id: workspace.id } })
        for (const sessionId of workspace.sessionIds) {
          if (seenSessions.has(sessionId)) continue
          const binding = this.sessionTenants.get(sessionId)
          if (binding !== undefined && binding.tenantId !== tenant.tenantId) continue
          seenSessions.add(sessionId)
          addSessionBindings(sessionId)
        }
      }
    }
    for (const [sessionId, binding] of this.sessionTenants) {
      if (seenSessions.has(sessionId)) continue
      if (binding.ownerKind === 'uouowork-user' && binding.userId === principal.userId
        && binding.origin === tenant.origin && binding.tenantId === tenant.tenantId) {
        addSessionBindings(sessionId)
      }
    }
    return bindings
  }

  /** Require the active tenant's verified account scope for every call and forwarded event. */
  private requiredResourcesForUser(userId: UouoUserId): readonly { readonly kind: 'uouoworkAccountScope'; readonly id: UouoAccountScopeId }[] {
    const tenant = this.activeTenantForUser(userId)
    return tenant === undefined ? [] : [{
      kind: 'uouoworkAccountScope',
      id: uouoworkAccountScopeId(userId, tenant.tenantId, tenant.origin),
    }]
  }

  private invalidateUserAccess(userId: UouoUserId): void {
    this.ctx.remoteAccess.invalidate({ kind: 'uouowork-user', userId })
  }

  /** Replace a follower's filtered Workspace baseline after its Session access changed. */
  private notifyWorkspaceAccessScopeChanged(): void {
    try {
      this.ctx.emit('workspace/access-scope-changed')
    } catch (error) {
      this.ctx.logger.warn(`uouowork-account: Workspace access refresh failed (${errorName(error)})`)
    }
  }

  private currentOwnerKind(): UouoSessionTenantBinding['ownerKind'] {
    return this.currentState().userId === undefined ? 'owner' : 'uouowork-user'
  }

  private bindingMatchesCurrentAccount(binding: UouoSessionTenantBinding, legacyOwnerSession = false): boolean {
    const state = this.currentState()
    if (legacyOwnerSession && state.session !== undefined) return true
    if (binding.userId !== state.session?.user.id || binding.origin !== this.origin) return false
    if (this.currentOwnerKind() === 'owner') {
      return binding.ownerKind === undefined || binding.ownerKind === 'owner' || binding.ownerKind === 'uouowork-user'
    }
    return binding.ownerKind === 'uouowork-user'
  }

  private isAttemptActive(attempt: LoginAttempt): boolean {
    return this.loginAttempts.get(attempt.state) === attempt && !attempt.controller.signal.aborted && !this.closed
  }

  /**
   * Read account state without exposing a bearer or PKCE verifier.
   * @returns client-safe identity and tenant state.
   */
  @Remote
  getSnapshot(): UouoAccountSnapshot {
    return this.snapshot()
  }

  /**
   * Read the signed-in user's current Uouo Work profile photo.
   * @param userId - expected Uouo Work user id; prevents reads from crossing an account switch.
   * @returns the bounded Matrix thumbnail data URL, or null when the account has no profile photo.
   * @throws when the current account does not match userId or Uouo Work cannot read the Matrix profile photo.
   */
  @Remote
  async getAvatar(userId: UouoUserId): Promise<string | null> {
    try {
      const session = this.requireSession()
      if (session.user.id !== userId) throw this.signedOutError()
      await this.clearLegacyAvatarOverride(session.user.id)
      const response = await this.requestJson('/api/v1/harness/avatar', {
        headers: bearerHeaders(session.token),
        signal: AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(this.requestTimeout)]),
      }, avatarEnvelopeSchema)
      if (this.session !== session) throw this.signedOutError()
      return response.data.avatar
    } catch (error) {
      this.ctx.logger.warn(`uouowork-account: profile avatar read failed (${errorName(error)})`)
      throw avatarRemoteFailure(error, 'read')
    }
  }

  /**
   * Upload, synchronize, or remove the signed-in user's Uouo Work profile photo.
   * @param userId - expected Uouo Work user id; prevents writes from crossing an account switch.
   * @param value - bounded PNG, JPEG, or WebP data URL, or null to remove it.
   * @returns the normalized shared profile photo, or null after removing it.
   * @throws when the current account does not match userId, the value is invalid, or Uouo Work cannot synchronize the photo.
   */
  @Remote
  async setAvatar(userId: UouoUserId, value: string | null): Promise<string | null> {
    try {
      const session = this.requireSession()
      if (session.user.id !== userId) throw this.signedOutError()
      const parsed = value === null ? null : avatarDataUrlSchema.safeParse(value)
      if (parsed !== null && !parsed.success) {
        throw new UouoAccountError('The profile image must be a bounded PNG, JPEG, or WebP data URL.', 'UOUO_AVATAR_INVALID')
      }
      const avatar = parsed === null ? null : parsed.data
      const response = await this.requestJson('/api/v1/harness/avatar', {
        method: 'PUT',
        headers: { ...bearerHeaders(session.token), 'content-type': 'application/json' },
        body: JSON.stringify({ image: avatar }),
        signal: AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(this.requestTimeout)]),
      }, avatarEnvelopeSchema)
      if (this.session !== session) throw this.signedOutError()
      await this.clearLegacyAvatarOverride(session.user.id)
      return response.data.avatar
    } catch (error) {
      this.ctx.logger.warn(`uouowork-account: profile avatar update failed (${errorName(error)})`)
      throw avatarRemoteFailure(error, 'write')
    }
  }

  /**
   * Read the supported account display preferences from Uouo Work.
   * @param userId - expected Uouo Work user id; prevents reads from crossing an account switch.
   * @returns the saved display language and theme mode, when configured.
   * @throws when the current account does not match userId or the Harness preferences API is unavailable.
   */
  @Remote
  async getPreferences(userId: UouoUserId): Promise<UouoAccountPreferences> {
    const session = this.requireSession()
    if (session.user.id !== userId) throw this.signedOutError()
    const response = await this.requestJson('/api/v1/harness/preferences', {
      headers: bearerHeaders(session.token), signal: this.lifetime.signal,
    }, accountPreferencesEnvelopeSchema)
    if (this.session !== session) throw this.signedOutError()
    return response.data
  }

  /**
   * Save supported display preferences to the account shared with Uouo Work.
   * @param userId - expected Uouo Work user id; prevents writes from crossing an account switch.
   * @param value - nonempty partial display language and theme update.
   * @returns the saved display language and theme mode, when configured.
   * @throws when the current account does not match userId, the patch is empty, or the Harness preferences API is unavailable.
   */
  @Remote
  async setPreferences(userId: UouoUserId, value: UouoAccountPreferences): Promise<UouoAccountPreferences> {
    const session = this.requireSession()
    if (session.user.id !== userId) throw this.signedOutError()
    const parsed = accountPreferencesPatchSchema.safeParse(value)
    if (!parsed.success) throw new UouoAccountError('Choose a display language or theme before saving.', 'UOUO_REQUEST_INVALID')

    const previous = this.preferenceWriteTail
    let release: () => void = () => {}
    this.preferenceWriteTail = new Promise((resolve) => { release = resolve })
    await previous
    try {
      if (this.session !== session) throw this.signedOutError()
      const response = await this.requestJson('/api/v1/harness/preferences', {
        method: 'PATCH',
        headers: { ...bearerHeaders(session.token), 'content-type': 'application/json' },
        body: encodeApiBody(parsed.data), signal: this.lifetime.signal,
      }, accountPreferencesEnvelopeSchema)
      if (this.session !== session) throw this.signedOutError()
      return response.data
    } finally {
      release()
    }
  }

  /**
   * Read the linked DSH Hosts for one active tenant membership.
   * @param userId - expected signed-in Uouo Work account identifier.
   * @param tenantId - active tenant whose linked Hosts are listed.
   * @returns linked endpoints and the account's selected Host for that tenant.
   */
  @Remote
  async listHostConnections(userId: UouoUserId, tenantId: UouoTenantId): Promise<UouoHostDirectory> {
    const session = this.requireSession()
    if (session.user.id !== userId) throw this.signedOutError()
    this.requireHostTenant(tenantId)
    const query = new URLSearchParams({ tenant_id: tenantId })
    const response = await this.requestJson(`/api/v1/harness/hosts?${query}`, {
      headers: bearerHeaders(session.token), signal: this.lifetime.signal,
    }, hostDirectoryEnvelopeSchema)
    if (this.session !== session) throw this.signedOutError()
    return response.data
  }

  /**
   * Rename an existing Host connection without changing its endpoint or execution location.
   * @param userId - expected signed-in Uouo Work account identifier.
   * @param tenantId - active tenant that owns the link.
   * @param hostId - existing account-and-tenant Host connection.
   * @param name - new display name.
   * @returns saved Host connection without credentials.
   */
  @Remote
  async renameHostConnection(userId: UouoUserId, tenantId: UouoTenantId,
    hostId: UouoHostConnectionId, name: string): Promise<UouoHostConnection> {
    const session = this.requireSession()
    if (session.user.id !== userId) throw this.signedOutError()
    this.requireHostTenant(tenantId)
    const response = await this.requestJson(`/api/v1/harness/hosts/${hostId}`, {
      method: 'PATCH', headers: { ...bearerHeaders(session.token), 'content-type': 'application/json' },
      body: encodeApiBody({ tenant_id: tenantId, name }), signal: this.lifetime.signal,
    }, hostConnectionEnvelopeSchema)
    if (this.session !== session) throw this.signedOutError()
    return response.data
  }

  /**
   * Create a one-time request that a candidate Host can consume after password reauthentication.
   * @param userId - expected signed-in Uouo Work account identifier.
   * @param tenantId - active tenant that owns the pending link.
   * @param input - requested Host name, origin and execution location.
   * @returns a short-lived opaque token to pass to the candidate Host in a URL fragment.
   */
  @Remote
  async createHostLinkChallenge(userId: UouoUserId, tenantId: UouoTenantId,
    input: { readonly name: string; readonly endpoint: string; readonly kind: 'cloud' | 'desktop' }): Promise<UouoHostLinkChallenge> {
    const session = this.requireSession()
    if (session.user.id !== userId) throw this.signedOutError()
    this.requireHostTenant(tenantId)
    const response = await this.requestJson('/api/v1/harness/hosts/challenges', {
      method: 'POST', headers: { ...bearerHeaders(session.token), 'content-type': 'application/json' },
      body: encodeApiBody({ tenant_id: tenantId, name: input.name, endpoint: input.endpoint, kind: input.kind }),
      signal: this.lifetime.signal,
    }, hostLinkChallengeEnvelopeSchema)
    if (this.session !== session) throw this.signedOutError()
    return response.data
  }

  /**
   * Complete a pending Host link using the fresh Harness session created by password reauthentication.
   * @param userId - expected signed-in Uouo Work account identifier.
   * @param tenantId - tenant to verify and associate with the candidate Host.
   * @param token - opaque, short-lived token issued by createHostLinkChallenge.
   * @returns the Host connection that the account may now select.
   */
  @Remote
  async completeHostLinkChallenge(userId: UouoUserId, tenantId: UouoTenantId, token: string): Promise<UouoHostConnection> {
    const session = this.requireSession()
    if (session.user.id !== userId) throw this.signedOutError()
    this.requireHostTenant(tenantId)
    if (!/^[A-Za-z0-9_-]{43}$/u.test(token)) {
      throw new UouoAccountError('The Host authentication request is invalid or expired.', 'UOUO_HOST_CHALLENGE_INVALID')
    }
    const response = await this.requestJson('/api/v1/harness/hosts/challenges/complete', {
      method: 'POST', headers: { ...bearerHeaders(session.token), 'content-type': 'application/json' },
      body: encodeApiBody({ tenant_id: tenantId, token }), signal: this.lifetime.signal,
    }, hostConnectionEnvelopeSchema)
    if (this.session !== session) throw this.signedOutError()
    return response.data
  }

  /**
   * Select one linked Host as the account's active Host for the tenant.
   * @param userId - expected signed-in Uouo Work account identifier.
   * @param tenantId - tenant that owns the selected link.
   * @param hostId - Host connection returned by listHostConnections.
   * @returns the selected account-level Host ID.
   */
  @Remote
  async selectHostConnection(userId: UouoUserId, tenantId: UouoTenantId,
    hostId: UouoHostConnectionId): Promise<UouoHostConnectionId> {
    const session = this.requireSession()
    if (session.user.id !== userId) throw this.signedOutError()
    this.requireHostTenant(tenantId)
    const query = new URLSearchParams({ tenant_id: tenantId })
    const response = await this.requestJson(`/api/v1/harness/hosts/${hostId}/active?${query}`, {
      method: 'PUT', headers: { ...bearerHeaders(session.token), 'content-type': 'application/json' },
      body: '{}', signal: this.lifetime.signal,
    }, activeHostEnvelopeSchema)
    if (this.session !== session) throw this.signedOutError()
    return brandString<UouoHostConnectionId>(response.data.activeHostId)
  }

  /**
   * Unlink a Host from one tenant without deleting its data.
   * @param userId - expected signed-in Uouo Work account identifier.
   * @param tenantId - tenant that owns the link.
   * @param hostId - Host connection returned by listHostConnections.
   * @returns void after the registry confirms removal.
   */
  @Remote
  async unlinkHostConnection(userId: UouoUserId, tenantId: UouoTenantId, hostId: UouoHostConnectionId): Promise<void> {
    const session = this.requireSession()
    if (session.user.id !== userId) throw this.signedOutError()
    this.requireHostTenant(tenantId)
    const query = new URLSearchParams({ tenant_id: tenantId })
    const response = await this.requestJson(`/api/v1/harness/hosts/${hostId}?${query}`, {
      method: 'DELETE', headers: bearerHeaders(session.token), signal: this.lifetime.signal,
    }, z.object({ success: z.literal(true), data: z.object({ removed: z.literal(true) }).strict() }).strict())
    if (this.session !== session || !response.data.removed) throw this.signedOutError()
  }

  private requireHostTenant(tenantId: UouoTenantId): void {
    if (!this.tenants.some(tenant => tenant.tenantId === tenantId)) {
      throw new UouoAccountError('Choose an active tenant before managing Host connections.', 'UOUO_TENANT_UNAVAILABLE')
    }
  }

  /**
   * Return the validated Uouo origin for Office mode navigation.
   * @returns the configured HTTPS or enabled loopback origin used by Desktop and Web clients.
   */
  @Remote
  getServiceOrigin(): string {
    this.currentState()
    return this.origin
  }

  /** Create a two-minute, one-use grant so Desktop Office can establish the matching Uouo Work login.
   * @returns an opaque ticket and verifier; the Matrix credential stays encrypted on Uouo Work.
   * @throws when no tenant is active, the Harness session has no Matrix delegation, or the API is unavailable.
   */
  @Remote
  async createOfficeSessionHandoff(): Promise<UouoOfficeSessionHandoff> {
    const session = this.requireSession()
    const tenantId = this.activeTenantId
    if (tenantId === null) throw new UouoAccountError('Select a tenant before opening Office mode.', 'UOUO_TENANT_UNAVAILABLE')
    const result = await this.requestJson('/api/v1/auth/harness/office-handoff', {
      method: 'POST', headers: bearerHeaders(session.token), body: JSON.stringify({ tenant_id: tenantId }),
      signal: AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(this.requestTimeout)]),
    }, officeSessionHandoffEnvelopeSchema)
    if (this.session !== session || this.activeTenantId !== tenantId) throw this.signedOutError()
    return result.data
  }

  /**
   * Subscribe to account changes; the first item is a complete snapshot.
   * @param signal - stream lifetime; aborting it never signs out the account.
   * @returns ordered state snapshots.
   */
  @Remote({ mode: 'stream' })
  async *watch(signal: AbortSignal): AsyncIterable<UouoAccountUpdate> {
    let pending = true
    let wake: (() => void) | undefined
    const changed = (): void => { pending = true; wake?.() }
    const abort = (): void => { wake?.() }
    this.listeners.add(changed)
    signal.addEventListener('abort', abort, { once: true })
    try {
      while (!this.closed && !signal.aborted) {
        if (pending) {
          pending = false
          yield { type: 'snapshot', state: this.snapshot() }
          continue
        }
        await new Promise<void>((resolve) => { wake = resolve })
      }
    } finally {
      this.listeners.delete(changed)
      signal.removeEventListener('abort', abort)
    }
  }

  /**
   * Create a PKCE authorize URL for the application-owned Uouo browser view.
   * @param tenantId - optional tenant to request during initial authorization.
   * @returns authorize URL, remembered email hint when available, and exact Desktop or Web callback URI; verifier stays in Host memory.
   */
  @Remote
  async startLogin(tenantId?: UouoTenantId): Promise<UouoLoginRequest> {
    return this.beginLogin(tenantId, 'account')
  }

  /** Start an explicit Uouo Work password reauthentication for a Host link.
   * @param tenantId - tenant that the new authorization must select.
   * @returns PKCE authorize URL, attempt ID, and exact callback URI.
   * @throws when the account is signed out, the tenant is unavailable, or another login is pending.
   */
  @Remote
  async startHostLinkReauthentication(tenantId: UouoTenantId): Promise<UouoLoginRequest> {
    const session = this.requireSession()
    if (!this.tenants.some(tenant => tenant.tenantId === tenantId)) {
      throw new UouoAccountError('Choose an active tenant before reauthenticating a Host link.', 'UOUO_TENANT_UNAVAILABLE')
    }
    if (this.session !== session) throw this.signedOutError()
    return this.beginLogin(tenantId, 'reauthentication')
  }

  private async beginLogin(tenantId: UouoTenantId | undefined, purpose: 'account' | 'browser' | 'reauthentication'): Promise<UouoLoginRequest> {
    this.ensureOpen()
    if (purpose === 'account' && this.session !== undefined) {
      throw new UouoAccountError('Sign out before starting another Uouo Work login.', 'UOUO_LOGIN_IN_PROGRESS')
    }
    if (purpose === 'reauthentication' && this.session === undefined) {
      throw new UouoAccountError('Sign in before reauthenticating a Host link.', 'UOUO_SIGN_IN_REQUIRED')
    }
    if (this.attempt?.phase === 'failed') this.cancelAttempt(this.attempt)
    if (purpose !== 'browser' && (this.attempt !== undefined || this.loginStartPending)) {
      throw new UouoAccountError('A Uouo Work login is already waiting for browser approval.', 'UOUO_LOGIN_IN_PROGRESS')
    }
    if (purpose !== 'browser') this.loginStartPending = true
    try {
      const rememberedEmail = purpose === 'browser' ? undefined : await this.loadLastLoginEmail()
      this.ensureOpen()
      if (purpose === 'account' && (this.session !== undefined || hasLoginAttempt(this.attempt))) {
        throw new UouoAccountError('A Uouo Work login is already waiting for browser approval.', 'UOUO_LOGIN_IN_PROGRESS')
      }
      if (purpose === 'reauthentication' && (this.session === undefined || hasLoginAttempt(this.attempt))) {
        throw new UouoAccountError('The current Uouo Work session changed before reauthentication started.', 'UOUO_LOGIN_IN_PROGRESS')
      }
      const redirectUri = this.callbackUri()
      const browserReturnUrl = purpose === 'browser' ? this.browserReturnUrl(redirectUri) : undefined
      const state = randomBytes(32).toString('base64url')
      const verifier = randomBytes(32).toString('base64url')
      const challenge = createHash('sha256').update(verifier).digest('base64url')
      const id = brandString<UouoLoginAttemptId>(randomUUID())
      const attempt: LoginAttempt = {
        id, state, verifier, redirectUri, purpose, accountKey: this.currentAccountKey(),
        browserReturnUrl, controller: new AbortController(), phase: 'waiting',
      }
      this.loginAttempts.set(state, attempt)
      this.currentState().activeAttemptState = state
      const authorize = new URL('/harness/authorize', this.origin)
      authorize.searchParams.set('redirect_uri', redirectUri)
      authorize.searchParams.set('state', state)
      authorize.searchParams.set('code_challenge', challenge)
      if (tenantId !== undefined) authorize.searchParams.set('tenant_id', tenantId)
      if (rememberedEmail !== undefined) authorize.searchParams.set('email', rememberedEmail)
      if (purpose === 'reauthentication') authorize.searchParams.set('prompt', 'login')
      this.changed()
      return { attemptId: id, authorizeUrl: authorize.href, redirectUri }
    } finally {
      if (purpose !== 'browser') this.loginStartPending = false
    }
  }

  /**
   * Cancel one pending browser login and discard its PKCE state.
   * @param attemptId - local attempt returned by startLogin.
   */
  @Remote
  cancelLogin(attemptId: UouoLoginAttemptId): void {
    const attempt = this.attempt
    if (attempt?.id !== attemptId) return
    this.cancelAttempt(attempt)
    this.changed()
  }

  /**
   * Fetch tenant memberships for the signed-in account.
   * @returns active memberships; tokens and inactive memberships stay private.
   */
  @Remote
  async listTenants(): Promise<readonly UouoTenant[]> {
    const session = this.requireSession()
    const tenants = await this.fetchTenants(session.token, this.lifetime.signal)
    if (this.session !== session) throw this.signedOutError()
    this.tenants = tenants
    if (this.activeTenantId === null || !tenants.some(item => item.tenantId === this.activeTenantId)) {
      this.selectTenant(tenants[0]?.tenantId ?? null)
    }
    await this.persistCurrentSession(session, tenants, this.activeTenantId).catch((error: unknown) => {
      this.ctx.logger.warn(`uouowork-account: refreshed session details could not be saved (${errorName(error)})`)
    })
    this.changed()
    return [...tenants]
  }

  /**
   * Read the selected tenant's capability and skill catalog.
   * @returns safe catalog metadata; non-executable capabilities remain visible with their policy fields.
   */
  @Remote
  async listCapabilities(): Promise<UouoCapabilityCatalog> {
    const session = this.requireSession()
    const tenantId = this.activeTenantId
    if (tenantId === null) throw new UouoAccountError('Select a tenant before reading its capabilities.', 'UOUO_TENANT_UNAVAILABLE')
    const catalog = await this.fetchCapabilities(session.token, tenantId, this.lifetime.signal)
    if (this.session !== session) throw this.signedOutError()
    return catalog
  }

  /**
   * Read the immutable tenant catalog assigned to one Session.
   * @param sessionId - live Session whose tenant was captured at creation.
   * @returns capabilities and skills for that Session's tenant.
   * @throws when the Session has no active-user tenant binding.
   */
  @sessionAccount
  async listCapabilitiesForSession(sessionId: SessionId): Promise<UouoCapabilityCatalog> {
    const session = this.requireSession()
    const tenantId = await this.getTenantForSession(sessionId)
    const catalog = await this.fetchCapabilities(session.token, tenantId, this.lifetime.signal)
    if (this.session !== session) throw this.signedOutError()
    return catalog
  }

  /**
   * Select the default tenant for Sessions created from now on.
   * @param tenantId - one active membership from listTenants.
   * @returns complete account snapshot after the selection.
   */
  @Remote
  async switchTenant(tenantId: UouoTenantId): Promise<UouoAccountSnapshot> {
    const session = this.requireSession()
    if (!this.tenants.some(tenant => tenant.tenantId === tenantId)) {
      throw new UouoAccountError('Choose an active tenant from this Uouo Work account.', 'UOUO_TENANT_UNAVAILABLE')
    }
    await this.persistCurrentSession(session, this.tenants, tenantId)
    if (this.session !== session) throw this.signedOutError()
    this.selectTenant(tenantId)
    this.changed()
    return this.snapshot()
  }

  /**
   * Clear local identity and abort model calls before asking Uouo to revoke the Platform session.
   * @returns signed-out state and whether server revocation was confirmed.
   */
  @Remote
  async logout(): Promise<UouoLogoutResult> {
    this.ensureOpen()
    const token = this.session?.token
    this.cancelAttempt()
    this.clearLocalSession()
    if (token !== undefined) {
      try {
        await this.clearStoredSession(token)
      } catch (error) {
        this.ctx.logger.error(`uouowork-account: signed-out session credential could not be removed (${errorName(error)})`)
      }
    }
    this.changed()
    this.emitSignedOut()
    if (token === undefined) return { state: this.snapshot(), revocation: 'no-session' }
    try {
      await this.revokeToken(token)
      return { state: this.snapshot(), revocation: 'confirmed' }
    } catch (error) {
      this.ctx.logger.warn(`uouowork-account: Platform session revocation was not confirmed (${errorName(error)})`)
      return { state: this.snapshot(), revocation: 'unconfirmed' }
    }
  }

  /**
   * Resolve a durable tenant binding for one live Session. An unstarted top-level Session follows the active tenant;
   * a Session with conversation content keeps its tenant unless its binding is unavailable or belongs to an older account or origin.
   * @param sessionId - Session identity stamped on an LLM request.
   * @returns the Session tenant after applying active-tenant and stale-binding rules.
   * @throws when the Session belongs to another user or the account is signed out.
   */
  @sessionAccount
  async getTenantForSession(sessionId: SessionId): Promise<UouoTenantId> {
    const session = this.requireSession()
    const liveSession = this.ctx.sessions.get(sessionId)
    if (liveSession === undefined) throw this.unboundSessionError()
    if (this.bindingFailures.has(sessionId)) {
      throw new UouoAccountError('This Session tenant binding could not be saved. Start a new task after storage is restored.', 'UOUO_SESSION_BINDING_FAILED')
    }
    const pendingWrite = this.bindingWrites.get(sessionId)
    if (pendingWrite !== undefined) {
      try { await pendingWrite }
      catch (error) {
        throw new UouoAccountError('This Session tenant binding could not be saved. Retry after storage is available.', 'UOUO_SESSION_BINDING_FAILED', { cause: error })
      }
    }
    if (this.session !== session) throw this.signedOutError()
    let binding = await this.storedBindingFor(sessionId)
    if (binding === undefined) {
      await this.bindUnboundSession(session, liveSession)
      binding = await this.storedBindingFor(sessionId)
    }
    const currentSession = this.ctx.sessions.get(sessionId)
    if (binding === undefined || currentSession === undefined || currentSession.header.createdAt !== binding.createdAt) {
      throw this.unboundSessionError()
    }
    const legacyOwnerSession = this.legacyOwnerSessionFor(sessionId)
    if (!this.bindingMatchesCurrentAccount(binding, legacyOwnerSession)) throw this.unboundSessionError()
    const boundTenantId = binding.tenantId
    if (!this.tenants.some(tenant => tenant.tenantId === boundTenantId)) {
      await this.rebindSessionToActiveTenant(session, currentSession)
    } else if ((legacyOwnerSession || isUnstartedTopLevelSession(currentSession))
      && this.activeTenantId !== null && this.activeTenantId !== boundTenantId) {
      await this.rebindSessionToActiveTenant(session, currentSession)
    } else if (binding.origin !== this.origin) {
      await this.rebindSessionToTenant(session, currentSession, boundTenantId)
    } else {
      this.sessionTenants.set(sessionId, binding)
      return binding.tenantId
    }
    if (this.session !== session) throw this.signedOutError()
    binding = await this.storedBindingFor(sessionId)
    if (binding === undefined) throw this.unboundSessionError()
    this.sessionTenants.set(sessionId, binding)
    return binding.tenantId
  }

  /**
   * Read the active tenant catalog for model selectors.
   * @param signal - optional cancellation for this catalog request.
   * @returns server models belonging to the currently selected tenant.
   */
  async listModels(signal?: AbortSignal): Promise<UouoModelCatalog> {
    const session = this.requireSession()
    const tenantId = this.activeTenantId
    if (tenantId === null) throw new UouoAccountError('Select a Uouo Work tenant before choosing a model.', 'UOUO_TENANT_UNAVAILABLE')
    return this.fetchModels(session, tenantId, signal)
  }

  /**
   * Read the model catalog for the tenant currently resolved for one Session.
   * @param sessionId - live Session whose resolved tenant supplies the catalog.
   * @param signal - optional cancellation for this catalog request.
   * @returns server models belonging to that Session's tenant.
   * @throws when the Session has no active-user tenant binding.
   */
  @sessionAccount
  async listModelsForSession(sessionId: SessionId, signal?: AbortSignal): Promise<UouoModelCatalog> {
    const session = this.requireSession()
    const tenantId = await this.getTenantForSession(sessionId)
    return this.fetchModels(session, tenantId, signal)
  }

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
  @sessionAccount
  async listModelsForSelection(sessionId: SessionId, signal?: AbortSignal): Promise<UouoModelCatalog> {
    const session = this.requireSession()
    const tenantId = await this.resolveModelSelectionTenant(sessionId, session)
    if (this.session !== session) throw this.signedOutError()
    return tenantId === undefined ? this.listModels(signal) : this.fetchModels(session, tenantId, signal)
  }

  /**
   * Verify a selected model against the Session tenant and bind an unbound live Session to the active tenant.
   * Top-level Sessions without conversation content follow the active tenant; Sessions with conversation content keep
   * their existing tenant.
   * @param sessionId - live Session whose user selected a Uouo Work model.
   * @param modelId - selected catalog model id or the tenant-default alias.
   * @returns whether the Session received a new durable tenant binding.
   * @throws when the selected model is unavailable, the Session belongs to another user, or the binding cannot be stored.
   */
  @sessionAccount
  async bindSessionForModelSelection(sessionId: SessionId, modelId: string): Promise<boolean> {
    const account = this.requireSession()
    const liveSession = this.ctx.sessions.get(sessionId)
    if (liveSession === undefined) throw this.unboundSessionError()

    const inFlight = this.modelSelectionBindingClaims.get(sessionId)
    if (inFlight !== undefined) {
      await inFlight
      const tenantId = await this.getTenantForSession(sessionId)
      await this.requireSelectableModel(account, tenantId, modelId)
      return false
    }

    const claim = Promise.resolve().then(() => this.bindModelSelectionClaim(account, sessionId, liveSession, modelId))
    this.modelSelectionBindingClaims.set(sessionId, claim)
    try {
      return await claim
    } finally {
      if (this.modelSelectionBindingClaims.get(sessionId) === claim) this.modelSelectionBindingClaims.delete(sessionId)
    }
  }

  private async bindModelSelectionClaim(
    account: LoginSession,
    sessionId: SessionId,
    liveSession: Session,
    modelId: string,
  ): Promise<boolean> {
    const existingTenantId = await this.resolveModelSelectionTenant(sessionId, account)
    if (existingTenantId !== undefined) {
      const unstarted = isUnstartedTopLevelSession(liveSession)
      const tenantId = unstarted
        ? await this.getTenantForSession(sessionId)
        : existingTenantId
      await this.requireSelectableModel(account, tenantId, modelId)
      if (unstarted && this.activeTenantId !== tenantId) {
        throw new UouoAccountError('The active tenant changed. Choose the model again for the current tenant.', 'UOUO_TENANT_UNAVAILABLE')
      }
      return false
    }

    if (this.session !== account) throw this.signedOutError()
    if (this.ctx.sessions.get(sessionId) !== liveSession) throw this.unboundSessionError()
    const stored = await this.storedBindingFor(sessionId)
    if (stored !== undefined && liveSession.header.createdAt !== stored.createdAt) {
      throw this.unboundSessionError()
    }
    if (stored !== undefined && !this.bindingMatchesCurrentAccount(stored, this.isLegacyOwnerWorkspaceSession(sessionId))) {
      throw this.unboundSessionError()
    }
    if (stored === undefined && liveSession.header.createdAt <= this.loginAt) throw this.unboundSessionError()
    const tenantId = this.activeTenantId
    if (tenantId === null) {
      throw new UouoAccountError('Select a Uouo Work tenant before choosing a model.', 'UOUO_TENANT_UNAVAILABLE')
    }
    await this.requireSelectableModel(account, tenantId, modelId)
    if (this.session !== account) throw this.signedOutError()
    if (this.activeTenantId !== tenantId) {
      throw new UouoAccountError('The active tenant changed. Choose the model again for the current tenant.', 'UOUO_TENANT_UNAVAILABLE')
    }
    if (this.bindingFailures.has(sessionId)) {
      throw new UouoAccountError('This Session tenant binding could not be saved. Retry after storage is available.', 'UOUO_SESSION_BINDING_FAILED')
    }
    const boundTenantId = await this.resolveModelSelectionTenant(sessionId, account)
    if (boundTenantId !== undefined) {
      await this.requireSelectableModel(account, boundTenantId, modelId)
      return false
    }
    this.persistSessionBinding(liveSession, {
      userId: account.user.id,
      ownerKind: this.currentOwnerKind(),
      tenantId,
      origin: this.origin,
      createdAt: liveSession.header.createdAt,
    })
    const write = this.bindingWrites.get(sessionId)
    if (write !== undefined) {
      try {
        await write
      } catch (error) {
        throw new UouoAccountError('This Session tenant binding could not be saved. Retry after storage is available.', 'UOUO_SESSION_BINDING_FAILED', { cause: error })
      }
    }
    if (this.bindingFailures.has(sessionId)) {
      throw new UouoAccountError('This Session tenant binding could not be saved. Retry after storage is available.', 'UOUO_SESSION_BINDING_FAILED')
    }
    if (this.session !== account) throw this.signedOutError()
    if (this.ctx.sessions.get(sessionId) !== liveSession) throw this.unboundSessionError()
    return true
  }

  /**
   * Send one model request through the tenant captured by its Session.
   * @param sessionId - originating Session; it is never rebound after a tenant switch.
   * @param modelId - tenant model id selected by the LLM adapter.
   * @param request - provider-neutral messages, tools, and generation options.
   * @param attribution - provider identity headers; authorization is always owned by this service.
   * @param signal - LLM request cancellation.
   * @returns complete response and tool calls from the tenant model endpoint.
   */
  @sessionAccount
  async completeForSession(
    sessionId: SessionId,
    modelId: string,
    request: UouoCompletionRequest,
    attribution: Readonly<Record<string, string>>,
    signal?: AbortSignal,
  ): Promise<UouoCompletion> {
    const session = this.requireSession()
    const tenantId = await this.getTenantForSession(sessionId)
    const resolvedModelId = modelId === UOUO_TENANT_DEFAULT_MODEL_ID
      ? (await this.fetchModels(session, tenantId, signal)).defaultModelId
      : modelId
    if (resolvedModelId === null) {
      throw new UouoAccountError('The Session tenant has no default model configured.', 'UOUO_MODEL_DEFAULT_UNAVAILABLE')
    }
    if (this.session !== session) throw this.signedOutError()
    if (attribution['user-agent'] === undefined || attribution['user-agent'].length === 0) {
      throw new UouoAccountError('The model request is missing Harness attribution.', 'UOUO_API_FAILED')
    }
    const body = encodeApiBody({ ...request, request_id: randomUUID(), session_id: sessionId, user: session.user.name })
    const controller = new AbortController()
    this.activeCalls.add(controller)
    const combined = AbortSignal.any([
      controller.signal, this.lifetime.signal, AbortSignal.timeout(this.requestTimeout),
      ...(signal === undefined ? [] : [signal]),
    ])
    try {
      const result = await this.requestJson(
        `/api/v1/harness/tenants/${encodeURIComponent(tenantId)}/models/${encodeURIComponent(resolvedModelId)}/complete`,
        {
          method: 'POST', headers: {
            ...bearerHeaders(session.token), 'content-type': 'application/json', 'user-agent': attribution['user-agent'],
          }, signal: combined,
          body,
        }, completionSchema,
      )
      if (this.session !== session) throw this.signedOutError()
      if (combined.aborted) throw combined.reason ?? this.signedOutError()
      return completionValue(result.data)
    } finally {
      this.activeCalls.delete(controller)
    }
  }

  /**
   * Invoke one directly executable Uouo Work Skill capability using the Session's immutable tenant binding.
   * @param sessionId - originating Session; it is never rebound after tenant switching.
   * @param capabilityId - capability id from the tenant catalog.
   * @param input - JSON object validated by the registered capability schema on the server.
   * @param signal - caller cancellation.
   * @returns a typed or generic validated result for one of the direct catalog capabilities.
   * @throws when the Session is unbound, the capability requires an Agent Task flow, or the API fails.
   */
  @sessionAccount
  async invokeCapabilityForSession(
    sessionId: SessionId,
    capabilityId: string,
    input: Readonly<Record<string, unknown>>,
    signal?: AbortSignal,
  ): Promise<UouoCapabilityResult> {
    const session = this.requireSession()
    const tenantId = await this.getTenantForSession(sessionId)
    const catalog = await this.fetchCapabilities(session.token, tenantId, AbortSignal.any([
      this.lifetime.signal, ...(signal === undefined ? [] : [signal]),
    ]))
    if (this.session !== session) throw this.signedOutError()
    const requestedInternalCapabilityId = normalizeCapabilityId(capabilityId)
    const capability = catalog.capabilities.find(item => item.id === capabilityId
      || normalizeCapabilityId(item.id) === requestedInternalCapabilityId)
    if (capability === undefined) {
      throw new UouoAccountError('This capability is not available in the tenant catalog.', 'UOUO_CAPABILITY_NOT_IMPLEMENTED')
    }
    if (!DIRECT_EXECUTABLE_CAPABILITY_IDS.has(requestedInternalCapabilityId)) {
      throw new UouoAccountError('This capability requires an Agent confirmation flow and cannot be invoked directly.', 'UOUO_CAPABILITY_REQUIRES_AGENT_CONFIRMATION')
    }
    if (!isDirectExecutableCapability(capability)) {
      throw new UouoAccountError('This capability is not currently executable for this tenant.', 'UOUO_CAPABILITY_NOT_IMPLEMENTED')
    }
    const controller = new AbortController()
    this.activeCalls.add(controller)
    const combined = AbortSignal.any([
      controller.signal, this.lifetime.signal, AbortSignal.timeout(this.requestTimeout),
      ...(signal === undefined ? [] : [signal]),
    ])
    try {
      const confirmationId = DIRECT_HARNESS_CONFIRMATION_CAPABILITY_IDS.has(requestedInternalCapabilityId)
        ? (await this.requestJson(
          `/api/v1/harness/tenants/${encodeURIComponent(tenantId)}/capabilities/${encodeURIComponent(capability.id)}/confirmations`,
          {
            method: 'POST',
            headers: { ...bearerHeaders(session.token), 'content-type': 'application/json' },
            signal: combined,
            body: encodeApiBody({ request_id: randomUUID(), session_id: sessionId, input, approve: true }),
          },
          z.object({ success: z.literal(true), data: z.object({ confirmation_id: z.string().uuid() }) }),
        )).data.confirmation_id
        : undefined
      if (this.session !== session) throw this.signedOutError()
      const envelope = await this.requestJson(
        `/api/v1/harness/tenants/${encodeURIComponent(tenantId)}/capabilities/${encodeURIComponent(capability.id)}/execute`,
        {
          method: 'POST',
          headers: { ...bearerHeaders(session.token), 'content-type': 'application/json' },
          signal: combined,
          body: encodeApiBody({
            request_id: randomUUID(), session_id: sessionId, input,
            ...(confirmationId === undefined ? {} : { confirmation_id: confirmationId }),
          }),
        }, capabilityEnvelopeSchema,
      )
      if (this.session !== session) throw this.signedOutError()
      if (combined.aborted) throw combined.reason ?? this.signedOutError()
      return parseCapabilityResult(capabilityId, envelope.data)
    } finally {
      this.activeCalls.delete(controller)
    }
  }

  /** Create an idempotent draft Uouo Work task for one Harness Session tenant.
   * @param sessionId - Harness Session whose tenant owns the task.
   * @param input - stable request ID, business domain, goal, and optional title.
   * @param signal - optional cancellation for the Platform request.
   * @returns the server-owned Task summary.
   */
  @sessionAccount
  async handoffTaskForSession(
    sessionId: SessionId,
    input: { requestId: string; domain: UouoTaskDomain; title?: string; goal: string },
    signal?: AbortSignal,
  ): Promise<UouoAgentTaskSummary> {
    const session = this.requireSession()
    const tenantId = await this.getTenantForSession(sessionId)
    const controller = new AbortController()
    this.activeCalls.add(controller)
    const combined = AbortSignal.any([
      controller.signal, this.lifetime.signal, AbortSignal.timeout(this.requestTimeout),
      ...(signal === undefined ? [] : [signal]),
    ])
    try {
      const response = await this.requestJson(
        `/api/v1/harness/tenants/${encodeURIComponent(tenantId)}/tasks`,
        {
          method: 'POST', headers: { ...bearerHeaders(session.token), 'content-type': 'application/json' }, signal: combined,
          body: encodeApiBody({
            request_id: input.requestId, domain: input.domain,
            ...(input.title === undefined ? {} : { title: input.title }), goal: input.goal,
          }),
        }, taskHandoffEnvelopeSchema,
      )
      if (this.session !== session) throw this.signedOutError()
      if (combined.aborted) throw combined.reason ?? this.signedOutError()
      return taskSummary(response.data)
    } finally {
      this.activeCalls.delete(controller)
    }
  }

  /** Read only a Task owned by the actor and tenant bound to one Harness Session.
   * @param sessionId - Harness Session whose tenant and user own the task.
   * @param taskId - Uouo Work Task identifier.
   * @param signal - optional cancellation for the Platform request.
   * @returns the server-owned Task summary.
   */
  @sessionAccount
  async getTaskForSession(sessionId: SessionId, taskId: string, signal?: AbortSignal): Promise<UouoAgentTaskSummary> {
    const session = this.requireSession()
    const tenantId = await this.getTenantForSession(sessionId)
    const controller = new AbortController()
    this.activeCalls.add(controller)
    const combined = AbortSignal.any([
      controller.signal, this.lifetime.signal, AbortSignal.timeout(this.requestTimeout),
      ...(signal === undefined ? [] : [signal]),
    ])
    try {
      const response = await this.requestJson(
        `/api/v1/harness/tenants/${encodeURIComponent(tenantId)}/tasks/${encodeURIComponent(taskId)}`,
        { headers: bearerHeaders(session.token), signal: combined }, taskHandoffEnvelopeSchema,
      )
      if (this.session !== session) throw this.signedOutError()
      if (combined.aborted) throw combined.reason ?? this.signedOutError()
      return taskSummary(response.data)
    } finally {
      this.activeCalls.delete(controller)
    }
  }

  /** Read source-classified facts or a recorded plan for a record owned by this Session's Task.
   * @param sessionId - Harness Session whose tenant and user own the Task.
   * @param taskId - Uouo Work Task identifier.
   * @param recordId - supply-chain record already associated with that Task.
   * @param signal - optional cancellation for the Platform request.
   * @returns validated scenario facts or plan with freshness, approval, and execution summaries when present.
   */
  @sessionAccount
  async getSupplyChainFactsForSession(
    sessionId: SessionId,
    taskId: string,
    recordId: string,
    signal?: AbortSignal,
  ): Promise<UouoSupplyChainFacts> {
    const session = this.requireSession()
    const tenantId = await this.getTenantForSession(sessionId)
    const parsed = z.object({ taskId: z.uuid(), recordId: z.uuid() }).strict().safeParse({ taskId, recordId })
    if (!parsed.success) throw new UouoAccountError('Supply-chain identifiers are invalid.', 'UOUO_REQUEST_INVALID')
    const controller = new AbortController()
    this.activeCalls.add(controller)
    const combined = AbortSignal.any([
      controller.signal, this.lifetime.signal, AbortSignal.timeout(this.requestTimeout),
      ...(signal === undefined ? [] : [signal]),
    ])
    const path = `/api/v1/agent/tasks/${encodeURIComponent(parsed.data.taskId)}/supply-chain/records/${encodeURIComponent(parsed.data.recordId)}/facts`
    try {
      const response = await this.requestJson(path, {
        headers: { ...bearerHeaders(session.token), 'x-tenant-id': tenantId }, signal: combined,
      }, supplyChainFactsEnvelopeSchema)
      if (this.session !== session) throw this.signedOutError()
      if (combined.aborted) throw combined.reason ?? this.signedOutError()
      const data = response.data
      return {
        scenario: data.scenario, source: data.source, synthetic: data.synthetic,
        ...(data.evaluatedAt === undefined ? {} : { evaluatedAt: data.evaluatedAt }),
        ...(data.supplyChain === undefined ? {} : { supplyChain: data.supplyChain === null ? null : { ...data.supplyChain } }),
        ...(data.calculation === undefined ? {} : { calculation: { ...data.calculation } }),
        ...(data.sandboxScenario === undefined ? {} : {
          sandboxScenario: data.sandboxScenario === null ? null : { ...data.sandboxScenario },
        }),
        ...(data.syntheticReservation === undefined ? {} : {
          syntheticReservation: data.syntheticReservation === null ? null : { ...data.syntheticReservation },
        }),
        ...(data.decisionFreshness === undefined ? {} : {
          decisionFreshness: data.decisionFreshness === null ? null : { ...data.decisionFreshness },
        }),
        ...(data.facts === undefined ? {} : { facts: { ...data.facts } }),
        ...(data.plan === undefined ? {} : { plan: { ...data.plan } }),
        ...(data.sourceDecision === undefined ? {} : {
          sourceDecision: data.sourceDecision === null ? null : { ...data.sourceDecision },
        }),
        ...(data.approval === undefined ? {} : { approval: data.approval === null ? null : { ...data.approval } }),
        ...(data.handoff === undefined ? {} : { handoff: data.handoff === null ? null : { ...data.handoff } }),
        ...(data.receipt === undefined ? {} : { receipt: data.receipt === null ? null : { ...data.receipt } }),
        ...(data.currentInventoryIncluded === undefined ? {} : {
          currentInventoryIncluded: data.currentInventoryIncluded,
        }),
      }
    } finally {
      this.activeCalls.delete(controller)
    }
  }

  /** Record or refresh Uouo Work's deterministic replenishment decision proposal.
   * @param sessionId - Harness Session whose tenant and user own the Task.
   * @param taskId - owned Uouo Work Task identifier.
   * @param recordId - replenishment record associated with that Task.
   * @param reason - required explanation when revising a prior decision after facts changed.
   * @param signal - caller cancellation.
   * @returns a bounded proposal summary that still requires Uouo Work review.
   */
  @sessionAccount
  async proposeSupplyChainDecisionForSession(
    sessionId: SessionId,
    taskId: string,
    recordId: string,
    reason?: string,
    signal?: AbortSignal,
  ): Promise<UouoSupplyChainDecisionSummary> {
    const session = this.requireSession()
    const tenantId = await this.getTenantForSession(sessionId)
    const parsed = z.object({ taskId: z.uuid(), recordId: z.uuid(), reason: z.string().trim().min(1).max(1000).optional() })
      .strict().safeParse({ taskId, recordId, ...(reason === undefined ? {} : { reason }) })
    if (!parsed.success) throw new UouoAccountError('Supply-chain decision request is invalid.', 'UOUO_REQUEST_INVALID')
    const controller = new AbortController()
    this.activeCalls.add(controller)
    const combined = AbortSignal.any([
      controller.signal, this.lifetime.signal, AbortSignal.timeout(this.requestTimeout),
      ...(signal === undefined ? [] : [signal]),
    ])
    try {
      const response = await this.requestJson(
        `/api/v1/agent/tasks/${encodeURIComponent(parsed.data.taskId)}/supply-chain/records/${encodeURIComponent(parsed.data.recordId)}/decisions`,
        { method: 'POST', headers: { ...bearerHeaders(session.token), 'x-tenant-id': tenantId,
          'content-type': 'application/json' }, signal: combined,
        body: encodeApiBody(parsed.data.reason === undefined ? {} : { reason: parsed.data.reason }) },
        supplyChainDecisionEnvelopeSchema,
      )
      if (this.session !== session) throw this.signedOutError()
      if (combined.aborted) throw combined.reason ?? this.signedOutError()
      return { ...response.data, blockers: [...response.data.blockers], calculation: { ...response.data.calculation } }
    } finally {
      this.activeCalls.delete(controller)
    }
  }

  /** Record a deterministic two-location inventory transfer proposal in Uouo Work.
   * @param sessionId - Harness Session whose tenant and user own the Task.
   * @param taskId - owned Uouo Work Task identifier.
   * @param input - product, locations, and tenant policy inputs for the transfer rules.
   * @param requestId - stable Harness tool call ID used to retry the same proposal safely.
   * @param signal - caller cancellation.
   * @returns a bounded facts and calculation summary that still requires Uouo Work review.
   */
  @sessionAccount
  async planSupplyChainTransferForSession(
    sessionId: SessionId,
    taskId: string,
    input: {
      sku: string
      productId: string
      variantId: string
      siteCode: string
      sourceLocationId: string
      destinationLocationId: string
      targetCoverDays: number
      sourceSafetyQuantity: number
      destinationSafetyQuantity: number
    },
    requestId: string,
    signal?: AbortSignal,
  ): Promise<UouoSupplyChainTransferProposal> {
    const session = this.requireSession()
    const tenantId = await this.getTenantForSession(sessionId)
    const parsed = z.object({ taskId: z.uuid(), requestId: z.string().trim().min(1).max(160),
      sku: z.string().trim().min(1).max(120), productId: z.uuid(), variantId: z.uuid(),
      siteCode: z.string().trim().min(1).max(120), sourceLocationId: z.string().trim().min(1).max(120),
      destinationLocationId: z.string().trim().min(1).max(120),
      targetCoverDays: z.number().min(0).max(365), sourceSafetyQuantity: z.number().min(0).max(1_000_000_000),
      destinationSafetyQuantity: z.number().min(0).max(1_000_000_000),
    }).strict().refine(value => value.sourceLocationId !== value.destinationLocationId)
      .safeParse({ taskId, requestId, ...input })
    if (!parsed.success) throw new UouoAccountError('Supply-chain transfer request is invalid.', 'UOUO_REQUEST_INVALID')
    const controller = new AbortController()
    this.activeCalls.add(controller)
    const combined = AbortSignal.any([
      controller.signal, this.lifetime.signal, AbortSignal.timeout(this.requestTimeout),
      ...(signal === undefined ? [] : [signal]),
    ])
    const idempotencyKey = createHash('sha256').update(`${sessionId}:${parsed.data.taskId}:${parsed.data.requestId}`).digest('hex')
    try {
      const response = await this.requestJson(
        `/api/v1/agent/tasks/${encodeURIComponent(parsed.data.taskId)}/supply-chain/transfers/plan`,
        { method: 'POST', headers: { ...bearerHeaders(session.token), 'x-tenant-id': tenantId,
          'content-type': 'application/json' }, signal: combined,
        body: encodeApiBody({ sku: parsed.data.sku, product_id: parsed.data.productId, variant_id: parsed.data.variantId,
          site_code: parsed.data.siteCode, source_location_id: parsed.data.sourceLocationId,
          destination_location_id: parsed.data.destinationLocationId, target_cover_days: parsed.data.targetCoverDays,
          source_safety_quantity: parsed.data.sourceSafetyQuantity,
          destination_safety_quantity: parsed.data.destinationSafetyQuantity, idempotency_key: idempotencyKey }) },
        supplyChainTransferProposalEnvelopeSchema,
      )
      if (this.session !== session) throw this.signedOutError()
      if (combined.aborted) throw combined.reason ?? this.signedOutError()
      return {
        ...response.data,
        record: { ...response.data.record },
        facts: { ...response.data.facts },
        calculation: { ...response.data.calculation },
        decision: { ...response.data.decision, blockers: [...response.data.decision.blockers] },
      }
    } finally {
      this.activeCalls.delete(controller)
    }
  }

  /** Submit an already prepared transfer after Uouo Work confirms its linked Workflow approval, or reconcile an unknown result.
   * @param sessionId - Harness Session whose tenant and user own the Task.
   * @param taskId - owned Uouo Work Task identifier.
   * @param recordId - owned inventory transfer record identifier.
   * @param input - approved decision and fixed connector operation.
   * @param requestId - stable Harness tool call ID for submit idempotency.
   * @param signal - caller cancellation.
   * @returns bounded execution status without the underlying planning event.
   */
  @sessionAccount
  async executeSupplyChainTransferForSession(
    sessionId: SessionId,
    taskId: string,
    recordId: string,
    input: {
      action: 'submit' | 'reconcile'
      connectorId: string
      decisionEventId: string
      idempotencyKey?: string
      externalReference?: string | null
    },
    requestId: string,
    signal?: AbortSignal,
  ): Promise<UouoSupplyChainTransferExecution> {
    const session = this.requireSession()
    const tenantId = await this.getTenantForSession(sessionId)
    const parsed = z.object({ taskId: z.uuid(), recordId: z.uuid(), requestId: z.string().trim().min(1).max(160),
      action: z.enum(['submit', 'reconcile']), connectorId: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/u),
      decisionEventId: z.uuid(), idempotencyKey: z.string().regex(/^[a-f0-9]{64}$/u).optional(),
      externalReference: z.string().trim().min(1).max(255).nullable().optional() }).strict()
      .superRefine((value, context) => {
        if (value.action === 'reconcile' && value.idempotencyKey === undefined) {
          context.addIssue({ code: 'custom', path: ['idempotencyKey'], message: 'Reconciliation requires the original idempotency key.' })
        }
      }).safeParse({ taskId, recordId, requestId, ...input })
    if (!parsed.success) throw new UouoAccountError('Supply-chain transfer execution request is invalid.', 'UOUO_REQUEST_INVALID')
    const controller = new AbortController()
    this.activeCalls.add(controller)
    const combined = AbortSignal.any([controller.signal, this.lifetime.signal, AbortSignal.timeout(this.requestTimeout),
      ...(signal === undefined ? [] : [signal])])
    const idempotencyKey = parsed.data.idempotencyKey
      ?? createHash('sha256').update(`${sessionId}:${parsed.data.taskId}:${parsed.data.recordId}:${parsed.data.requestId}`).digest('hex')
    try {
      const response = await this.requestJson(
        `/api/v1/agent/tasks/${encodeURIComponent(parsed.data.taskId)}/supply-chain/records/${encodeURIComponent(parsed.data.recordId)}/transfer-execution`,
        { method: 'POST', headers: { ...bearerHeaders(session.token), 'x-tenant-id': tenantId, 'content-type': 'application/json' },
          signal: combined, body: encodeApiBody({ action: parsed.data.action, connector_id: parsed.data.connectorId,
            decision_event_id: parsed.data.decisionEventId, idempotency_key: idempotencyKey,
            ...(parsed.data.externalReference === undefined ? {} : { external_reference: parsed.data.externalReference }) }) },
        supplyChainTransferExecutionEnvelopeSchema,
      )
      if (this.session !== session) throw this.signedOutError()
      if (combined.aborted) throw combined.reason ?? this.signedOutError()
      return { ...response.data }
    } finally {
      this.activeCalls.delete(controller)
    }
  }

  /** Submit an approved, prepared procurement draft or reconcile an unknown submission result.
   * @param sessionId - Harness Session whose tenant and user own the Task.
   * @param taskId - owned Uouo Work Task identifier.
   * @param recordId - owned procurement record identifier.
   * @param input - approved decision, authorized connector, and optional original reconciliation key.
   * @param requestId - stable Harness tool call ID for submit idempotency.
   * @param signal - caller cancellation.
   * @returns bounded execution status without the underlying planning event.
   */
  async executeSupplyChainProcurementForSession(
    sessionId: SessionId,
    taskId: string,
    recordId: string,
    input: {
      action: 'submit' | 'reconcile'
      connectorId: string
      decisionEventId: string
      idempotencyKey?: string
      externalReference?: string | null
    },
    requestId: string,
    signal?: AbortSignal,
  ): Promise<UouoSupplyChainProcurementExecution> {
    const session = this.requireSession()
    const tenantId = await this.getTenantForSession(sessionId)
    const parsed = z.object({ taskId: z.uuid(), recordId: z.uuid(), requestId: z.string().trim().min(1).max(160),
      action: z.enum(['submit', 'reconcile']), connectorId: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/u),
      decisionEventId: z.uuid(), idempotencyKey: z.string().regex(/^[a-f0-9]{64}$/u).optional(),
      externalReference: z.string().trim().min(1).max(255).nullable().optional() }).strict()
      .superRefine((value, context) => {
        if (value.action === 'reconcile' && value.idempotencyKey === undefined) {
          context.addIssue({ code: 'custom', path: ['idempotencyKey'], message: 'Reconciliation requires the original idempotency key.' })
        }
      }).safeParse({ taskId, recordId, requestId, ...input })
    if (!parsed.success) throw new UouoAccountError('Supply-chain procurement execution request is invalid.', 'UOUO_REQUEST_INVALID')
    const controller = new AbortController()
    this.activeCalls.add(controller)
    const combined = AbortSignal.any([controller.signal, this.lifetime.signal, AbortSignal.timeout(this.requestTimeout),
      ...(signal === undefined ? [] : [signal])])
    const idempotencyKey = parsed.data.idempotencyKey
      ?? createHash('sha256').update(`${sessionId}:${parsed.data.taskId}:${parsed.data.recordId}:${parsed.data.requestId}`).digest('hex')
    try {
      const response = await this.requestJson(
        `/api/v1/agent/tasks/${encodeURIComponent(parsed.data.taskId)}/supply-chain/records/${encodeURIComponent(parsed.data.recordId)}/procurement-execution`,
        { method: 'POST', headers: { ...bearerHeaders(session.token), 'x-tenant-id': tenantId, 'content-type': 'application/json' },
          signal: combined, body: encodeApiBody({ action: parsed.data.action, connector_id: parsed.data.connectorId,
            decision_event_id: parsed.data.decisionEventId, idempotency_key: idempotencyKey,
            ...(parsed.data.externalReference === undefined ? {} : { external_reference: parsed.data.externalReference }) }) },
        supplyChainProcurementExecutionEnvelopeSchema,
      )
      if (this.session !== session) throw this.signedOutError()
      if (combined.aborted) throw combined.reason ?? this.signedOutError()
      return { ...response.data }
    } finally {
      this.activeCalls.delete(controller)
    }
  }

  /** Record a completed manual supply-chain action for review in Uouo Work.
   * @param sessionId - Harness Session whose tenant and user own the Task.
   * @param taskId - owned Uouo Work Task identifier.
   * @param recordId - owned replenishment or transfer record identifier.
   * @param input - current decision and user-provided action, external reference, evidence reference, and note.
   * @param requestId - stable Harness tool call ID used to derive the receipt idempotency key.
   * @param signal - caller cancellation.
   * @returns bounded receipt summary awaiting Uouo Work review; this method does not perform the reported action.
   */
  @sessionAccount
  async reportSupplyChainExecutionReceiptForSession(
    sessionId: SessionId,
    taskId: string,
    recordId: string,
    input: {
      decisionEventId: string
      actionType: 'purchase_order_reported' | 'inventory_transfer_reported' | 'other'
      externalReference: string
      evidenceReference: string
      note: string
    },
    requestId: string,
    signal?: AbortSignal,
  ): Promise<UouoSupplyChainExecutionReceipt> {
    const session = this.requireSession()
    const tenantId = await this.getTenantForSession(sessionId)
    const parsed = z.object({ taskId: z.uuid(), recordId: z.uuid(), requestId: z.string().trim().min(1).max(160),
      decisionEventId: z.uuid(), actionType: z.enum(['purchase_order_reported', 'inventory_transfer_reported', 'other']),
      externalReference: z.string().trim().min(1).max(200), evidenceReference: z.string().trim().min(1).max(500),
      note: z.string().trim().min(1).max(1000) }).strict().safeParse({ taskId, recordId, requestId, ...input })
    if (!parsed.success) throw new UouoAccountError('Supply-chain execution receipt request is invalid.', 'UOUO_REQUEST_INVALID')
    const controller = new AbortController()
    this.activeCalls.add(controller)
    const combined = AbortSignal.any([controller.signal, this.lifetime.signal, AbortSignal.timeout(this.requestTimeout),
      ...(signal === undefined ? [] : [signal])])
    const idempotencyKey = createHash('sha256')
      .update(`${sessionId}:${parsed.data.taskId}:${parsed.data.recordId}:receipt:${parsed.data.requestId}`).digest('hex')
    try {
      const response = await this.requestJson(
        `/api/v1/agent/tasks/${encodeURIComponent(parsed.data.taskId)}/supply-chain/records/${encodeURIComponent(parsed.data.recordId)}/execution-receipts`,
        { method: 'POST', headers: { ...bearerHeaders(session.token), 'x-tenant-id': tenantId, 'content-type': 'application/json' },
          signal: combined, body: encodeApiBody({ decision_event_id: parsed.data.decisionEventId, action_type: parsed.data.actionType,
            external_reference: parsed.data.externalReference, evidence_reference: parsed.data.evidenceReference,
            note: parsed.data.note, idempotency_key: idempotencyKey }) },
        supplyChainExecutionReceiptEnvelopeSchema,
      )
      if (this.session !== session) throw this.signedOutError()
      if (combined.aborted) throw combined.reason ?? this.signedOutError()
      return { ...response.data }
    } finally {
      this.activeCalls.delete(controller)
    }
  }

  /** Create a procurement proposal from the current replenishment decision and saved supplier selection.
   * @param sessionId - Harness Session whose tenant and user own the Task.
   * @param taskId - owned Uouo Work Task identifier.
   * @param input - replenishment decision and explicit inbound quantity policy.
   * @param requestId - stable Harness tool call ID used for safe retries.
   * @param signal - caller cancellation.
   * @returns a bounded proposal that still requires review in Uouo Work.
   */
  @sessionAccount
  async planSupplyChainProcurementForSession(
    sessionId: SessionId,
    taskId: string,
    input: { sourceRecordId: string; sourceDecisionEventId: string; quantityBasis: 'with_confirmed_inbound' | 'without_inbound' },
    requestId: string,
    signal?: AbortSignal,
  ): Promise<UouoSupplyChainProcurementProposal> {
    const session = this.requireSession()
    const tenantId = await this.getTenantForSession(sessionId)
    const parsed = z.object({ taskId: z.uuid(), sourceRecordId: z.uuid(), sourceDecisionEventId: z.uuid(),
      quantityBasis: z.enum(['with_confirmed_inbound', 'without_inbound']), requestId: z.string().trim().min(1).max(160) })
      .strict().safeParse({ taskId, ...input, requestId })
    if (!parsed.success) throw new UouoAccountError('Supply-chain procurement request is invalid.', 'UOUO_REQUEST_INVALID')
    const controller = new AbortController()
    this.activeCalls.add(controller)
    const combined = AbortSignal.any([controller.signal, this.lifetime.signal, AbortSignal.timeout(this.requestTimeout),
      ...(signal === undefined ? [] : [signal])])
    const idempotencyKey = createHash('sha256').update(`${sessionId}:${parsed.data.taskId}:${parsed.data.requestId}`).digest('hex')
    try {
      const response = await this.requestJson(
        `/api/v1/agent/tasks/${encodeURIComponent(parsed.data.taskId)}/supply-chain/procurement/from-replenishment`,
        { method: 'POST', headers: { ...bearerHeaders(session.token), 'x-tenant-id': tenantId, 'content-type': 'application/json' },
          signal: combined, body: encodeApiBody({ source_record_id: parsed.data.sourceRecordId,
            source_decision_event_id: parsed.data.sourceDecisionEventId, quantity_basis: parsed.data.quantityBasis,
            confirm: true, idempotency_key: idempotencyKey }) },
        supplyChainProcurementProposalEnvelopeSchema,
      )
      if (this.session !== session) throw this.signedOutError()
      if (combined.aborted) throw combined.reason ?? this.signedOutError()
      return { ...response.data, record: { ...response.data.record }, decision: { ...response.data.decision,
        blockers: [...response.data.decision.blockers] }, source: { ...response.data.source },
      quantity: { ...response.data.quantity }, supplier: { ...response.data.supplier } }
    } finally {
      this.activeCalls.delete(controller)
    }
  }

  /** List safe supply-chain record summaries attached to an owned Task.
   * @param sessionId - Harness Session whose tenant and user own the Task.
   * @param taskId - Uouo Work Task identifier.
   * @param signal - optional cancellation for the Platform request.
   * @returns task-scoped records without workflow or execution event contents.
   */
  @sessionAccount
  async listSupplyChainRecordsForSession(
    sessionId: SessionId,
    taskId: string,
    signal?: AbortSignal,
  ): Promise<{ readonly total: number; readonly records: readonly UouoSupplyChainRecordSummary[] }> {
    const session = this.requireSession()
    const tenantId = await this.getTenantForSession(sessionId)
    const parsedTaskId = z.uuid().safeParse(taskId)
    if (!parsedTaskId.success) throw new UouoAccountError('Supply-chain Task identifier is invalid.', 'UOUO_REQUEST_INVALID')
    const controller = new AbortController()
    this.activeCalls.add(controller)
    const combined = AbortSignal.any([
      controller.signal, this.lifetime.signal, AbortSignal.timeout(this.requestTimeout),
      ...(signal === undefined ? [] : [signal]),
    ])
    const path = `/api/v1/agent/tasks/${encodeURIComponent(parsedTaskId.data)}/supply-chain/records`
    try {
      const response = await this.requestJson(path, {
        headers: { ...bearerHeaders(session.token), 'x-tenant-id': tenantId }, signal: combined,
      }, supplyChainRecordsEnvelopeSchema)
      if (this.session !== session) throw this.signedOutError()
      if (combined.aborted) throw combined.reason ?? this.signedOutError()
      return { total: response.data.total, records: response.data.records }
    } finally {
      this.activeCalls.delete(controller)
    }
  }

  /** Create or reuse an owned replenishment record linked to one Uouo Work Task.
   * @param sessionId - Harness Session whose tenant and user own the Task.
   * @param taskId - Uouo Work Task identifier.
   * @param input - catalog-backed SKU context and stable idempotency key.
   * @param signal - optional cancellation for the Platform request.
   * @returns safe record summary and whether this request created it.
   */
  @sessionAccount
  async createSupplyChainRecordForSession(
    sessionId: SessionId,
    taskId: string,
    input: {
      title?: string
      sku: string
      productId: string
      variantId: string
      siteCode: string
      locationId: string
      idempotencyKey: string
    },
    signal?: AbortSignal,
  ): Promise<{ readonly created: boolean; readonly record: UouoSupplyChainRecordSummary }> {
    const session = this.requireSession()
    const tenantId = await this.getTenantForSession(sessionId)
    const parsed = z.object({ taskId: z.uuid(), title: z.string().trim().min(1).max(120).optional(),
      sku: z.string().trim().min(1).max(120), productId: z.uuid(), variantId: z.uuid(),
      siteCode: z.string().trim().min(1).max(120), locationId: z.string().trim().min(1).max(120),
      idempotencyKey: z.string().trim().min(8).max(120) }).strict().safeParse({ taskId, ...input })
    if (!parsed.success) throw new UouoAccountError('Supply-chain record parameters are invalid.', 'UOUO_REQUEST_INVALID')
    const controller = new AbortController()
    this.activeCalls.add(controller)
    const combined = AbortSignal.any([
      controller.signal, this.lifetime.signal, AbortSignal.timeout(this.requestTimeout),
      ...(signal === undefined ? [] : [signal]),
    ])
    const path = `/api/v1/agent/tasks/${encodeURIComponent(parsed.data.taskId)}/supply-chain/records`
    try {
      const response = await this.requestJson(path, {
        method: 'POST', headers: { ...bearerHeaders(session.token), 'x-tenant-id': tenantId, 'content-type': 'application/json' },
        signal: combined,
        body: encodeApiBody({ ...(parsed.data.title === undefined ? {} : { title: parsed.data.title }), sku: parsed.data.sku,
          product_id: parsed.data.productId, variant_id: parsed.data.variantId, site_code: parsed.data.siteCode,
          location_id: parsed.data.locationId, idempotency_key: parsed.data.idempotencyKey }),
      }, supplyChainRecordCreateEnvelopeSchema)
      if (this.session !== session) throw this.signedOutError()
      if (combined.aborted) throw combined.reason ?? this.signedOutError()
      return { created: response.data.created, record: { ...response.data.record, source: { ...response.data.record.source } } }
    } finally {
      this.activeCalls.delete(controller)
    }
  }

  /** Start or continue a source-free Agent Task turn under per-action approval policy.
   * @param sessionId - Harness Session whose tenant and user own the task.
   * @param input - Task identifier, stable request ID, and user message.
   * @param signal - optional cancellation for the Platform request.
   * @returns the server-owned Task summary after the event stream opens.
   */
  @sessionAccount
  async sendTaskMessageForSession(
    sessionId: SessionId,
    input: { taskId: string; requestId: string; message: string },
    signal?: AbortSignal,
  ): Promise<UouoAgentTaskSummary> {
    const session = this.requireSession()
    const tenantId = await this.getTenantForSession(sessionId)
    const parsedInput = z.object({
      taskId: z.uuid(), requestId: z.string().trim().min(1).max(160), message: z.string().trim().min(1).max(12_000),
    })
      .strict().safeParse(input)
    if (!parsedInput.success) throw new UouoAccountError('Task message parameters are invalid.', 'UOUO_REQUEST_INVALID')
    const controller = new AbortController()
    this.activeCalls.add(controller)
    const combined = AbortSignal.any([
      controller.signal, this.lifetime.signal, AbortSignal.timeout(this.requestTimeout),
      ...(signal === undefined ? [] : [signal]),
    ])
    const path = `/api/v1/agent/tasks/${encodeURIComponent(parsedInput.data.taskId)}/messages`
    try {
      let response: Response
      try {
        response = await fetch(new URL(`${this.apiPathPrefix}${path}`, this.origin), {
          method: 'POST', redirect: 'error', signal: combined,
          headers: { ...bearerHeaders(session.token), 'content-type': 'application/json', 'x-tenant-id': tenantId },
          body: encodeApiBody({
            message: parsedInput.data.message,
            idempotency_key: taskMessageIdempotencyKey(sessionId, parsedInput.data.taskId, parsedInput.data.requestId),
            execution_mode: 'agent', execution_policy: 'request_approval',
          }),
        })
      } catch (error) {
        if (combined.aborted) throw combined.reason ?? error
        throw new UouoAccountError('Uouo Work could not confirm the Task message outcome; read Task status before retrying.', 'UOUO_API_FAILED', { cause: error })
      }
      if (response.status === 401) {
        if (await this.isSessionUnauthorized(session.token, path)) {
          this.expireSession(session.token)
          throw this.signedOutError()
        }
        throw new UouoAccountError(`Uouo Work returned HTTP 401 at ${path}.`, 'UOUO_API_FAILED', { transient: true })
      }
      if (!response.ok) {
        const responseCode = await this.readPlatformErrorCode(response)
        const detail = responseCode === undefined ? '' : ` (${responseCode})`
        throw new UouoAccountError(`Uouo Work returned HTTP ${response.status}${detail} at ${path}.`, 'UOUO_API_FAILED')
      }
      if (!await discardTaskMessageEventStream(response)) {
        throw new UouoAccountError('Uouo Work returned an invalid Agent Task stream.', 'UOUO_RESPONSE_INVALID')
      }
      if (this.session !== session) throw this.signedOutError()
      if (combined.aborted) throw combined.reason ?? this.signedOutError()
      return await this.getTaskForSession(sessionId, parsedInput.data.taskId, signal)
    } finally {
      this.activeCalls.delete(controller)
    }
  }

  private async fetchTenants(token: string, signal: AbortSignal): Promise<UouoTenant[]> {
    const response = await this.requestJson('/api/v1/harness/tenants', {
      method: 'GET', headers: bearerHeaders(token), signal: AbortSignal.any([signal, AbortSignal.timeout(this.requestTimeout)]),
    }, tenantListSchema)
    return response.data.tenants.filter(item => item.status === 'active').map(item => ({
      tenantId: brandString<UouoTenantId>(item.tenantId), name: item.name, status: 'active',
      ...(item.tenantSlug === undefined ? {} : { tenantSlug: item.tenantSlug }),
      ...(item.role === undefined ? {} : { role: item.role }),
    }))
  }

  private async fetchModels(session: LoginSession, tenantId: UouoTenantId, signal?: AbortSignal): Promise<UouoModelCatalog> {
    if (this.session !== session) throw this.signedOutError()
    const now = Date.now()
    const cached = this.modelCatalogCache.get(tenantId)
    if (cached !== undefined && cached.expiresAt > now) return cached.catalog
    if (cached !== undefined) this.modelCatalogCache.delete(tenantId)
    const retryAt = this.modelCatalogRetryAt.get(tenantId) ?? 0
    if (retryAt > now) throw this.modelCatalogRateLimitError(retryAt - now)
    if (retryAt !== 0) this.modelCatalogRetryAt.delete(tenantId)
    if (signal === undefined) {
      const pending = this.modelCatalogLoads.get(tenantId)
      if (pending !== undefined) return pending
    }
    const load = this.fetchModelsFromPlatform(session, tenantId, signal)
    if (signal !== undefined) return load
    this.modelCatalogLoads.set(tenantId, load)
    try {
      return await load
    } finally {
      if (this.modelCatalogLoads.get(tenantId) === load) this.modelCatalogLoads.delete(tenantId)
    }
  }

  private async fetchModelsFromPlatform(
    session: LoginSession, tenantId: UouoTenantId, signal?: AbortSignal,
  ): Promise<UouoModelCatalog> {
    const combined = AbortSignal.any([
      this.lifetime.signal, AbortSignal.timeout(this.requestTimeout), ...(signal === undefined ? [] : [signal]),
    ])
    try {
      const result = await this.requestJson(
        `/api/v1/harness/tenants/${encodeURIComponent(tenantId)}/models`,
        { method: 'GET', headers: bearerHeaders(session.token), signal: combined }, modelCatalogSchema,
      )
      if (this.session !== session) throw this.signedOutError()
      if (combined.aborted) throw combined.reason ?? this.signedOutError()
      if (result.data.defaultModelId !== null
        && !result.data.models.some(model => model.id === result.data.defaultModelId)) {
        throw new UouoAccountError('Uouo Work returned a tenant default that is absent from its model catalog.', 'UOUO_RESPONSE_INVALID')
      }
      const catalog = {
        models: result.data.models.map(model => ({
          id: model.id, modelId: model.modelId, displayName: model.displayName, providerType: model.providerType,
          supportsVision: model.supportsVision,
          ...(model.contextTokens === undefined ? {} : { contextTokens: model.contextTokens }),
          ...(model.maxOutputTokens === undefined ? {} : { maxOutputTokens: model.maxOutputTokens }),
          ...(model.temperature === undefined ? {} : { temperature: model.temperature }),
          ...(model.inputPricePerMillion === undefined ? {} : { inputPricePerMillion: model.inputPricePerMillion }),
          ...(model.outputPricePerMillion === undefined ? {} : { outputPricePerMillion: model.outputPricePerMillion }),
          ...(model.priceCurrency === undefined ? {} : { priceCurrency: model.priceCurrency }),
        })),
        defaultModelId: result.data.defaultModelId,
      }
      this.modelCatalogRetryAt.delete(tenantId)
      if (this.modelCatalogCacheTtl > 0) {
        this.modelCatalogCache.set(tenantId, { catalog, expiresAt: Date.now() + this.modelCatalogCacheTtl })
      }
      return catalog
    } catch (error) {
      if (error instanceof UouoAccountError && error.code === 'UOUO_RATE_LIMITED' && error.retryAfterMs !== undefined) {
        this.modelCatalogRetryAt.set(tenantId, Date.now() + error.retryAfterMs)
      }
      throw error
    }
  }

  private modelCatalogRateLimitError(retryAfterMs: number): UouoAccountError {
    const seconds = Math.max(1, Math.ceil(retryAfterMs / 1_000))
    return new UouoAccountError(
      `Uouo Work is temporarily rate-limiting tenant model loading. Retry in about ${seconds} seconds.`,
      'UOUO_RATE_LIMITED', { retryAfterMs },
    )
  }

  private async fetchCapabilities(token: string, tenantId: UouoTenantId, signal: AbortSignal): Promise<UouoCapabilityCatalog> {
    const response = await this.requestJson(
      `/api/v1/harness/tenants/${encodeURIComponent(tenantId)}/capabilities`,
      { method: 'GET', headers: bearerHeaders(token), signal: AbortSignal.any([signal, AbortSignal.timeout(this.requestTimeout)]) },
      capabilityCatalogSchema,
    )
    if (response.data.tenantId !== tenantId) {
      throw new UouoAccountError('Uouo Work returned a capability catalog for another tenant.', 'UOUO_RESPONSE_INVALID')
    }
    return {
      tenantId,
      capabilities: response.data.capabilities.map(capability => ({
        ...capability,
        requiredPermissions: [...capability.requiredPermissions],
        providerTypes: [...capability.providerTypes],
        inputSchema: structuredClone(capability.inputSchema),
      })),
      skills: response.data.skills.map((skill) => {
        const { pluginMetadata, businessDomains, ...publicSkill } = skill
        return {
          ...publicSkill,
          capabilityIds: [...skill.capabilityIds],
          ...(businessDomains === undefined ? {} : { businessDomains: [...businessDomains] }),
          ...(pluginMetadata === undefined ? {} : { pluginMetadata: {
            dependencies: pluginMetadata.dependencies.map(dependency => ({ ...dependency })),
            requiredPermissions: [...pluginMetadata.requiredPermissions],
            riskLevel: pluginMetadata.riskLevel,
          } }),
        }
      }),
    }
  }

  /**
   * 取消当前所有 pending 的 OAuth attempt（用于 Desktop 端模式切换时清理残留）。
   */
  private async handleCancel(_request: IncomingMessage, response: ServerResponse): Promise<void> {
    for (const attempt of [...this.loginAttempts.values()]) {
      this.cancelAttempt(attempt)
    }
    this.changed()
    response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    response.end(JSON.stringify({ ok: true }))
  }

  /** Resolve Host-owned navigation targets for a failed OAuth callback page.
   * @param attempt - pending or failed login attempt whose browser return URL should be reused, when known.
   * @param allowRetry - whether to offer a fresh browser sign-in entry alongside returning to the app.
   * @returns return/retry links; both are omitted when no trusted Host origin can be derived.
   */
  private callbackErrorOptions(attempt?: LoginAttempt, allowRetry = true): CallbackErrorPageOptions {
    let returnUrl: string | undefined
    if (attempt?.browserReturnUrl !== undefined) returnUrl = attempt.browserReturnUrl
    else if (attempt !== undefined) {
      try { returnUrl = callbackReturnUrl(attempt.redirectUri) } catch { returnUrl = undefined }
    }
    let origin: string | undefined
    try { origin = new URL(this.callbackBaseUrl ?? this.ctx.webServer.getOrigin()).origin } catch { origin = undefined }
    if (returnUrl === undefined && origin !== undefined) returnUrl = `${origin}/`
    const browserFlow = attempt === undefined || attempt.browserReturnUrl !== undefined
    const retryUrl = allowRetry && browserFlow && origin !== undefined
      ? `${origin}${BROWSER_LOGIN_PATH}?dsh_client=1&dsh_surface=web` : undefined
    return {
      ...(returnUrl === undefined ? {} : { returnUrl }),
      ...(retryUrl === undefined ? {} : { retryUrl }),
    }
  }

  private async handleCallback(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.method !== 'GET') {
      writeCallback(response, 400, 'No Uouo Work login is waiting.', this.callbackErrorOptions()); return
    }
    let callback: URL
    try { callback = new URL(request.url ?? '/', this.callbackUri()) }
    catch {  writeCallback(response, 400, 'The login callback is invalid.', this.callbackErrorOptions()); return }
    const state = callback.searchParams.get('state')
    const attempt = state === null ? undefined : this.loginAttempts.get(state)
    if (attempt === undefined || attempt.phase !== 'waiting') {
      writeCallback(response, 400, 'No Uouo Work login is waiting.', this.callbackErrorOptions(attempt)); return
    }
    await this.withAccountKey(attempt.accountKey, async () => this.handleCallbackForAttempt(request, response, callback, attempt))
  }

  private async handleCallbackForAttempt(
    request: IncomingMessage, response: ServerResponse, callback: URL, attempt: LoginAttempt,
  ): Promise<void> {
    const redirect = new URL(attempt.redirectUri)
    const requestHost = request.headers.host?.toLowerCase()
    const authority = callback.protocol === redirect.protocol && callback.origin === redirect.origin
      && callback.host === redirect.host && requestHost === redirect.host.toLowerCase()
      && callback.searchParams.getAll('state').length === 1
    const state = callback.searchParams.get('state')
    if (callback.pathname !== CALLBACK_PATH || !authority || !sameSecret(state, attempt.state)) {
      writeCallback(response, 400, 'The login callback could not be verified.', this.callbackErrorOptions(attempt)); return
    }
    const code = callback.searchParams.get('code')
    if (code === null || code.length === 0 || code.length > 4096
      || callback.searchParams.getAll('code').length !== 1 || callback.searchParams.has('error')) {
      attempt.phase = 'failed'
      attempt.message = 'Uouo Work did not complete this login.'
      if (attempt.purpose === 'browser') this.removeAttempt(attempt)
      this.changed()
      writeCallback(response, 400, attempt.message, this.callbackErrorOptions(attempt)); return
    }
    attempt.phase = 'exchanging'
    this.changed()
    if (attempt.purpose === 'browser') {
      try {
        const completed = await this.exchangeCode(attempt, code)
        const remoteConnection = this.remoteConnection
        const browserReturnUrl = attempt.browserReturnUrl
        const userId = attempt.userId
        if (!completed || remoteConnection === undefined || browserReturnUrl === undefined || userId === undefined) {
          writeCallback(response, 503, 'Uouo Work login could not be completed. Return to the Harness and try again.', this.callbackErrorOptions(attempt)); return
        }
        if (!remoteConnection.completeExternalBrowserLogin({
          principal: { kind: 'uouowork-user', subject: userId }, request, response,
        })) {
          writeCallback(response, 503, 'Uouo Work login could not be completed. Return to the Harness and try again.', this.callbackErrorOptions(attempt)); return
        }
        response.writeHead(303, {
          'cache-control': 'no-store', 'location': browserReturnUrl, 'referrer-policy': 'no-referrer',
        })
        response.end()
      } catch (error) {
        this.failAttempt(attempt, error)
        this.cancelAttempt(attempt)
        writeCallback(response, 400, 'Uouo Work login could not be completed. Return to the Harness and try again.', this.callbackErrorOptions(attempt))
      }
      return
    }
    if (this.desktopCallback) {
      try {
        if (!await this.exchangeCode(attempt, code)) {
          writeCallback(response, 503, 'Uouo Work login could not be completed. Return to Desktop and try again.', this.callbackErrorOptions(attempt))
          return
        }
        writeDesktopAuthorizationCallback(response)
      } catch (error) {
        this.failAttempt(attempt, error)
        writeCallback(response, 503, 'Uouo Work login could not be completed. Return to Desktop and try again.', this.callbackErrorOptions(attempt))
      }
      return
    }
    writeSuccessfulCallback(response, callbackReturnUrl(attempt.redirectUri))
    void this.exchangeCode(attempt, code).catch((error: unknown) => { this.failAttempt(attempt, error) })
  }

  private admitOAuthCallback(request: WebAuthRequest): { readonly kind: 'allow' } | undefined {
    const state = request.url.searchParams.get('state')
    const attempt = state === null ? undefined : this.loginAttempts.get(state)
    if (attempt === undefined || attempt.phase !== 'waiting' || request.method !== 'GET'
      || request.transport !== 'http'
      || request.url.pathname !== CALLBACK_PATH || header(request, 'sec-fetch-site') !== 'cross-site'
      || header(request, 'sec-fetch-mode') !== 'navigate' || header(request, 'sec-fetch-dest') !== 'document') return
    const redirect = new URL(attempt.redirectUri)
    if (header(request, 'host')?.toLowerCase() !== redirect.host.toLowerCase()) return
    const origin = header(request, 'origin')
    if (origin !== undefined && origin !== this.origin) return
    return { kind: 'allow' }
  }

  private admitBrowserLoginStart(request: WebAuthRequest): { readonly kind: 'allow' } | undefined {
    if (request.method !== 'GET' || request.transport !== 'http' || request.url.pathname !== BROWSER_LOGIN_PATH
      || header(request, 'sec-fetch-mode') !== 'navigate' || header(request, 'sec-fetch-dest') !== 'document') return
    const target = request.url
    const launch = webAgentLaunch(target)
    if (target.search !== '' && !launch) return
    let callback: URL
    try { callback = new URL(this.callbackUri()) }
    catch (_invalidCallback) { return }
    if (header(request, 'host')?.toLowerCase() !== callback.host.toLowerCase()) return
    const site = header(request, 'sec-fetch-site')
    const origin = header(request, 'origin')
    if (site === 'same-origin' && (origin === undefined || origin === callback.origin)) return { kind: 'allow' }
    if ((site === 'same-site' || site === 'cross-site') && launch && (origin === undefined || origin === this.origin)) {
      return { kind: 'allow' }
    }
    return
  }

  private async handleBrowserLoginStart(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.method !== 'GET') {  writeCallback(response, 405, 'Use a browser navigation to start Uouo Work login.', this.callbackErrorOptions(undefined, false)); return }
    let url: URL
    try { url = new URL(request.url ?? '/', this.callbackUri()) }
    catch (_invalidUrl) {  writeCallback(response, 400, 'The Uouo Work login request is invalid.', this.callbackErrorOptions(undefined, false)); return }
    if (url.pathname !== BROWSER_LOGIN_PATH || (url.search !== '' && !webAgentLaunch(url))) {
      writeCallback(response, 400, 'The Uouo Work login request is invalid.', this.callbackErrorOptions(undefined, false)); return
    }
    try {
      const tenantId = requestedWebAgentTenant(url)
      const login = await this.beginLogin(tenantId, 'browser')
      response.writeHead(303, {
        'cache-control': 'no-store', 'location': login.authorizeUrl, 'referrer-policy': 'no-referrer',
      })
      response.end()
    } catch (error) {
      this.ctx.logger.warn(`uouowork-account: browser sign-in could not start (${errorName(error)})`)
      writeCallback(response, 409, 'Uouo Work sign-in could not be started. Return to the Harness and try again.', this.callbackErrorOptions(undefined, false))
    }
  }

  private async exchangeCode(attempt: LoginAttempt, code: string): Promise<boolean> {
    const exchange = await this.requestJson('/api/v1/auth/harness/exchange', {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.any([
        attempt.controller.signal, AbortSignal.timeout(this.requestTimeout),
      ]),
      body: JSON.stringify({ code, code_verifier: attempt.verifier, redirect_uri: attempt.redirectUri }),
    }, exchangeSchema)
    const token = exchange.data.accessToken
    const expiresAt = Date.parse(exchange.data.expiresAt)
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
      await this.revokeAbandonedToken(token)
      throw new UouoAccountError('Uouo Work returned an expired Platform session.', 'UOUO_RESPONSE_INVALID')
    }
    if (!this.isAttemptActive(attempt)) {
      await this.revokeAbandonedToken(token)
      return false
    }
    let tenants: UouoTenant[]
    try {
      tenants = await this.fetchTenants(token, AbortSignal.any([
        attempt.controller.signal, AbortSignal.timeout(this.requestTimeout),
      ]))
    } catch (error) {
      await this.revokeAbandonedToken(token)
      throw error
    }
    if (!this.isAttemptActive(attempt)) {
      await this.revokeAbandonedToken(token)
      return false
    }
    const user: UouoUser = {
      id: brandString<UouoUserId>(exchange.data.user.id), email: exchange.data.user.email,
      name: exchange.data.user.name,
      ...(exchange.data.user.matrixUsername === undefined ? {} : { matrixUsername: exchange.data.user.matrixUsername }),
    }
    const selectedTenantId = brandString<UouoTenantId>(exchange.data.tenantId)
    if (!tenants.some(tenant => tenant.tenantId === selectedTenantId)) {
      await this.revokeAbandonedToken(token)
      throw new UouoAccountError('Uouo Work authorized a tenant that is not an active membership.', 'UOUO_RESPONSE_INVALID')
    }
    const browserUserId = userIdFromAccountKey(attempt.accountKey)
    if (attempt.purpose !== 'browser' && browserUserId !== undefined && browserUserId !== user.id) {
      await this.revokeAbandonedToken(token)
      throw new UouoAccountError(
        'The OAuth user does not match this browser identity. Start a new browser login to use another account.',
        'UOUO_BROWSER_IDENTITY_MISMATCH',
      )
    }
    const targetKey = attempt.purpose === 'browser' ? accountKeyForUser(user.id) : attempt.accountKey
    attempt.userId = user.id
    const committed = await this.withAccountKey(targetKey, async () => {
      try {
        await this.restoreSessionBindings()
      } catch (error) {
        await this.revokeAbandonedToken(token)
        throw error
      }
      if (!this.isAttemptActive(attempt)) {
        await this.revokeAbandonedToken(token)
        return false
      }
      if (expiresAt <= Date.now()) {
        await this.revokeAbandonedToken(token)
        throw new UouoAccountError('Uouo Work returned an expired Platform session.', 'UOUO_RESPONSE_INVALID')
      }
      const session: LoginSession = { token, expiresAt, user }
      try {
        await this.writeSessionCredential(session, tenants, selectedTenantId)
      } catch (error) {
        await this.revokeAbandonedToken(token)
        throw error
      }
      if (!this.isAttemptActive(attempt)) {
        await this.clearStoredSession(token).catch((error: unknown) => {
          this.ctx.logger.error(`uouowork-account: cancelled session credential could not be removed (${errorName(error)})`)
        })
        await this.revokeAbandonedToken(token)
        return false
      }
      const previousSession = this.session
      this.clearLocalSession()
      this.lifetime = new AbortController()
      this.loginAt = Date.now()
      this.session = session
      this.tenants = tenants
      this.selectTenant(selectedTenantId)
      this.scheduleExpiry(this.session)
      this.changed()
      await this.rememberLastLoginEmail(user.email)
      if (previousSession !== undefined && previousSession.token !== token) await this.revokeAbandonedToken(previousSession.token)
      return true
    })
    if (committed) {
      this.withAccountKey(attempt.accountKey, () => {
        this.removeAttempt(attempt)
        this.changed()
      })
    }
    return committed
  }

  private async revokeToken(token: string): Promise<void> {
    await this.requestJson('/api/v1/auth/harness/logout', {
      method: 'POST', headers: bearerHeaders(token), signal: AbortSignal.timeout(this.requestTimeout),
    }, revokeSchema)
  }

  private async revokeAbandonedToken(token: string): Promise<void> {
    try {
      await this.revokeToken(token)
    } catch (error) {
      this.ctx.logger.warn(`uouowork-account: abandoned Platform session revocation was not confirmed (${errorName(error)})`)
    }
  }

  private scheduleExpiry(session: LoginSession): void {
    if (this.expiryTimer !== undefined) clearTimeout(this.expiryTimer)
    const delay = Math.min(session.expiresAt - Date.now(), 2_147_483_647)
    this.expiryTimer = setTimeout(() => {
      if (this.session !== session) return
      if (session.expiresAt <= Date.now()) this.expireSession(session.token)
      else this.scheduleExpiry(session)
    }, Math.max(delay, 1))
    this.expiryTimer.unref()
  }

  private failAttempt(attempt: LoginAttempt, error: unknown): void {
    if (!this.isAttemptActive(attempt)) return
    attempt.phase = 'failed'
    attempt.message = error instanceof UouoAccountError
      ? error.message : 'Uouo Work could not finish login. Try again.'
    this.ctx.logger.warn(`uouowork-account: browser authorization or code exchange failed (${errorName(error)})`)
    this.changed()
  }

  private bindNewSession(session: Session): void {
    const parent = session.header.parentSession
    const inherited = parent === undefined ? undefined : this.sessionTenants.get(parent)
    if (inherited !== undefined) {
      this.withAccountKey(inherited.ownerKind === 'owner' ? OWNER_ACCOUNT_KEY : accountKeyForUser(inherited.userId), () => {
        if (this.session === undefined || this.activeTenantId === null || !this.bindingMatchesCurrentAccount(inherited)) return
        this.persistSessionBinding(session, { ...inherited, createdAt: session.header.createdAt })
      })
      return
    }
    // Top-level creation is bound explicitly by its Remote command, where the request principal is still available.
  }

  /** Read one Session's durable binding from memory or the binding table. */
  private async storedBindingFor(sessionId: SessionId): Promise<UouoSessionTenantBinding | undefined> {
    try {
      const table = await this.bindingTableReady
      return this.sessionTenants.get(sessionId) ?? table.get(sessionId)
    } catch (error) {
      throw new UouoAccountError('Session tenant storage is unavailable. Retry after storage is restored.', 'UOUO_SESSION_BINDING_FAILED', { cause: error })
    }
  }

  /** Restrict the Host Session catalog to bindings owned by the active Uouo account and tenant. */
  private sessionVisibleInActiveTenant(sessionId: SessionId): boolean {
    const account = this.session
    const tenantId = this.activeTenantId
    if (this.legacyOwnerAccount()) {
      const legacyTenant = this.legacyOwnerWorkspaceTenantOfSession(sessionId)
      if (legacyTenant !== undefined) {
        if (tenantId === null || legacyTenant !== tenantId) return false
        const binding = this.sessionTenants.get(sessionId)
        return binding === undefined || binding.tenantId === tenantId
      }
    }
    if (account === undefined || tenantId === null) return this.currentOwnerKind() === 'owner'
    const binding = this.sessionTenants.get(sessionId)
    return binding !== undefined
      && binding.userId === account.user.id
      && (this.currentOwnerKind() === 'owner'
        ? binding.ownerKind === undefined || binding.ownerKind === 'owner' || binding.ownerKind === 'uouowork-user'
        : binding.ownerKind === 'uouowork-user')
      && binding.origin === this.origin
      && binding.tenantId === tenantId
  }

  /** Whether one Session belongs to a legacy Host-owned Workspace created before account scoping. */
  private isLegacyOwnerWorkspaceSession(sessionId: SessionId): boolean {
    return this.legacyOwnerWorkspaceTenantOfSession(sessionId) !== undefined
  }

  private legacyOwnerWorkspaceTenantOfSession(sessionId: SessionId): string | undefined {
    for (const workspace of this.ctx.workspaceRegistry.list()) {
      if (workspace.ownerUserId !== undefined || workspace.ownerTenantId !== undefined
        || workspace.ownerOrigin !== undefined || !workspace.sessionIds.includes(sessionId)) continue
      return this.legacyOwnerWorkspaceTenantOf(workspace.sessionIds)
    }
    return undefined
  }

  /** Wait for the latest durable binding write of one Session to settle. */
  private async awaitBindingWrite(sessionId: SessionId): Promise<void> {
    const write = this.bindingWrites.get(sessionId)
    if (write === undefined) return
    try {
      await write
    } catch (error) {
      throw new UouoAccountError('This Session tenant binding could not be saved. Retry after storage is available.', 'UOUO_SESSION_BINDING_FAILED', { cause: error })
    }
    if (this.bindingFailures.has(sessionId)) {
      throw new UouoAccountError('This Session tenant binding could not be saved. Retry after storage is available.', 'UOUO_SESSION_BINDING_FAILED')
    }
  }

  /** Claim an unbound live Session for the current account and active tenant. */
  private async bindUnboundSession(account: LoginSession, session: Session): Promise<void> {
    if (session.header.parentSession !== undefined || session.header.createdAt <= this.loginAt) throw this.unboundSessionError()
    const tenantId = this.activeTenantId
    if (tenantId === null) throw new UouoAccountError('Select a Uouo Work tenant before choosing a model.', 'UOUO_TENANT_UNAVAILABLE')
    const pending = this.unboundBindingClaims.get(session.id)
    if (pending !== undefined) {
      await pending
      return
    }
    const claim = (async () => {
      const table = await this.bindingTableReady
      if (table.get(session.id) !== undefined) return
      if (this.session !== account) throw this.signedOutError()
      if (this.ctx.sessions.get(session.id) !== session) return
      this.persistSessionBinding(session, {
        userId: account.user.id,
        ownerKind: this.currentOwnerKind(),
        tenantId,
        origin: this.origin,
        createdAt: session.header.createdAt,
      })
      await this.awaitBindingWrite(session.id)
    })()
    this.unboundBindingClaims.set(session.id, claim)
    try {
      await claim
    } finally {
      if (this.unboundBindingClaims.get(session.id) === claim) this.unboundBindingClaims.delete(session.id)
    }
  }

  /** Rewrite one Session binding for the current account, origin, and selected active tenant. */
  private async rebindSessionToTenant(account: LoginSession, session: Session, tenantId: UouoTenantId): Promise<void> {
    this.persistSessionBinding(session, {
      userId: account.user.id,
      ownerKind: this.currentOwnerKind(),
      tenantId,
      origin: this.origin,
      createdAt: session.header.createdAt,
    })
    await this.awaitBindingWrite(session.id)
  }

  /** Move a Session whose bound tenant is no longer active onto the current active tenant. */
  private async rebindSessionToActiveTenant(account: LoginSession, session: Session): Promise<void> {
    const tenantId = this.activeTenantId
    if (tenantId === null) throw new UouoAccountError('Select a Uouo Work tenant before choosing a model.', 'UOUO_TENANT_UNAVAILABLE')
    await this.rebindSessionToTenant(account, session, tenantId)
  }

  /**
   * Resolve the tenant for model selection from a live Session or its stored binding,
   * returning undefined when no active tenant binding exists.
   */
  private async resolveModelSelectionTenant(sessionId: SessionId, account: LoginSession): Promise<UouoTenantId | undefined> {
    if (this.ctx.sessions.get(sessionId) !== undefined) {
      try {
        const tenantId = await this.getTenantForSession(sessionId)
        if (this.session !== account) throw this.signedOutError()
        return tenantId
      } catch (error) {
        if (!(error instanceof UouoAccountError) || error.code !== 'UOUO_SESSION_UNBOUND') throw error
        return undefined
      }
    }
    const pendingWrite = this.bindingWrites.get(sessionId)
    if (pendingWrite !== undefined) {
      try {
        await pendingWrite
      } catch (error) {
        throw new UouoAccountError('This Session tenant binding could not be saved. Retry after storage is available.', 'UOUO_SESSION_BINDING_FAILED', { cause: error })
      }
    }
    if (this.bindingFailures.has(sessionId)) {
      throw new UouoAccountError('This Session tenant binding could not be saved. Retry after storage is available.', 'UOUO_SESSION_BINDING_FAILED')
    }
    if (this.session !== account) throw this.signedOutError()
    const binding = await this.storedBindingFor(sessionId)
    if (this.session !== account) throw this.signedOutError()
    if (binding !== undefined && !this.bindingMatchesCurrentAccount(binding, this.legacyOwnerSessionFor(sessionId))) {
      throw this.unboundSessionError()
    }
    if (binding === undefined || !this.tenants.some(tenant => tenant.tenantId === binding.tenantId)) return undefined
    return binding.tenantId
  }

  /** Require a model id or default alias to remain in one tenant's current catalog. */
  private async requireSelectableModel(
    account: LoginSession,
    tenantId: UouoTenantId,
    modelId: string,
  ): Promise<void> {
    const catalog = await this.fetchModels(account, tenantId)
    if (this.session !== account) throw this.signedOutError()
    const resolvedModelId = modelId === UOUO_TENANT_DEFAULT_MODEL_ID ? catalog.defaultModelId : modelId
    if (resolvedModelId === null) {
      throw new UouoAccountError('The selected tenant has no default Uouo Work model configured.', 'UOUO_MODEL_DEFAULT_UNAVAILABLE')
    }
    if (!catalog.models.some(model => model.id === resolvedModelId)) {
      throw new UouoAccountError('The selected model is not available in this tenant.', 'UOUO_MODEL_UNAVAILABLE')
    }
  }

  /** Load every owner's durable binding without rewriting another owner's Session history. */
  private async restoreSessionBindings(): Promise<void> {
    try {
      await Promise.all([...this.bindingWrites.values()].map(write => write.then(() => undefined, () => undefined)))
      const table = await this.bindingTableReady
      for (const [sessionId, binding] of table.entries()) {
        if (!this.sessionTenants.has(sessionId)) this.sessionTenants.set(sessionId, binding)
      }
      for (const [sessionId, binding] of this.sessionTenants) {
        if (table.get(sessionId) === undefined && !this.bindingWrites.has(sessionId)) this.sessionTenants.delete(sessionId)
        else if (binding.origin === this.origin) this.invalidateUserAccess(binding.userId)
      }
    } catch (error) {
      throw new UouoAccountError('Session tenant storage could not be loaded. Retry after storage is restored.', 'UOUO_SESSION_BINDING_FAILED', { cause: error })
    }
  }

  private persistSessionBinding(session: Session, binding: UouoSessionTenantBinding): void {
    this.bindingFailures.delete(session.id)
    this.sessionTenants.set(session.id, binding)
    if (binding.ownerKind === 'uouowork-user') {
      this.invalidateUserAccess(binding.userId)
      this.notifyWorkspaceAccessScopeChanged()
    }
    const write = this.bindingTableReady.then(table => table.put(session.id, binding))
    this.bindingWrites.set(session.id, write)
    void write.then(() => {
      if (this.bindingWrites.get(session.id) === write) this.bindingWrites.delete(session.id)
    }, (error: unknown) => {
      if (this.ctx.sessions.get(session.id) === session) {
        this.bindingFailures.add(session.id)
        this.sessionTenants.delete(session.id)
        if (binding.ownerKind === 'uouowork-user') {
          this.invalidateUserAccess(binding.userId)
          this.notifyWorkspaceAccessScopeChanged()
        }
      }
      if (this.bindingWrites.get(session.id) === write) this.bindingWrites.delete(session.id)
      this.ctx.logger.error(`uouowork-account: Session tenant binding could not be persisted (${errorName(error)})`)
    })
  }

  private releaseSessionBinding(session: Session): void {
    this.bindingFailures.delete(session.id)
  }

  private callbackUri(): string {
    let origin: URL
    try { origin = new URL(this.callbackBaseUrl ?? this.ctx.webServer.getOrigin()) }
    catch (error) { throw new UouoAccountError('The Host callback server is not ready for Uouo login.', 'UOUO_CALLBACK_UNAVAILABLE', { cause: error }) }
    const loopback = isLoopback(origin.hostname)
    if (origin.username !== '' || origin.password !== '' || origin.search !== '' || origin.hash !== ''
      || !(origin.protocol === 'https:' || (loopback && origin.protocol === 'http:'))
      || (loopback && origin.port.length === 0)) {
      throw new UouoAccountError(
        'Uouo login requires a loopback HTTP callback or a configured HTTPS Web URL.',
        'UOUO_CALLBACK_UNAVAILABLE',
      )
    }
    origin.pathname = origin.pathname.endsWith('/') ? origin.pathname : `${origin.pathname}/`
    return new URL(CALLBACK_PATH.slice(1), origin).href
  }

  private browserReturnUrl(redirectUri: string): string {
    const url = new URL(callbackReturnUrl(redirectUri))
    url.searchParams.set('dsh_client', '1')
    url.searchParams.set('dsh_surface', 'web')
    return url.href
  }

  private async clearLegacyAvatarOverride(userId: UouoUserId): Promise<void> {
    try {
      const table = await this.avatarTableReady
      if (table !== null && table.get(userId) !== undefined) await table.delete(userId)
    } catch (error) {
      this.ctx.logger.warn(`uouowork-account: legacy local profile photo could not be removed (${errorName(error)})`)
    }
  }

  private async requestJson<T>(path: string, init: RequestInit, schema: ZodType<T>): Promise<T> {
    let response: Response
    try {
      response = await fetch(new URL(`${this.apiPathPrefix}${path}`, this.origin), { ...init, redirect: 'error' })
    } catch (error) {
      if (init.signal?.aborted) throw init.signal.reason ?? error
      throw new UouoAccountError(`Uouo Work request failed at ${path}.`, 'UOUO_API_FAILED', { cause: error, transient: true })
    }
    if (response.status === 401 && path !== '/api/v1/auth/harness/exchange') {
      const token = authorizationToken(init.headers)
      if (token !== undefined && await this.isSessionUnauthorized(token, path)) {
        this.expireSession(token)
        throw this.signedOutError()
      }
      throw new UouoAccountError(`Uouo Work returned HTTP 401 at ${path}.`, 'UOUO_API_FAILED', { transient: true })
    }
    if (response.status === 409 && path.endsWith('/execute')) {
      throw new UouoAccountError('This capability requires an Agent confirmation flow.', 'UOUO_CAPABILITY_REQUIRES_AGENT_CONFIRMATION')
    }
    if (response.status === 501 && path.endsWith('/execute')) {
      throw new UouoAccountError('This read-only capability is not implemented by the Host.', 'UOUO_CAPABILITY_NOT_IMPLEMENTED')
    }
    if (!response.ok) {
      const retryAfter = response.status === 429 ? retryAfterMs(response.headers.get('retry-after')) : undefined
      const responseCode = await this.readPlatformErrorCode(response)
      if (response.status === 429) {
        const delay = retryAfter === undefined ? '' : ` Retry in about ${Math.max(1, Math.ceil(retryAfter / 1_000))} seconds.`
        const detail = responseCode === undefined ? '' : ` (${responseCode})`
        throw new UouoAccountError(
          `Uouo Work returned HTTP 429${detail} at ${path}.${delay}`,
          'UOUO_RATE_LIMITED', retryAfter === undefined ? undefined : { retryAfterMs: retryAfter },
        )
      }
      if (response.status === 503 && path.endsWith('/models')) {
        const detail = responseCode === undefined ? '' : ` (${responseCode})`
        const nextStep = responseCode === 'SPACE_MEMBERSHIP_UNAVAILABLE'
          ? 'Verify tenant Space membership and retry.'
          : responseCode === 'TENANT_DIRECTORY_UNAVAILABLE'
            ? 'Check tenant directory availability and retry.'
            : responseCode === 'AI_SERVICE_CENTER_UNAVAILABLE'
              ? 'Check the tenant model pool and Uouo Work API logs.'
              : 'Retry later or check Uouo Work service logs.'
        throw new UouoAccountError(
          `Uouo Work could not load this tenant model catalog (HTTP 503${detail}). ${nextStep}`,
          'UOUO_API_FAILED',
          { transient: true },
        )
      }
      const detail = responseCode === undefined ? '' : ` (${responseCode})`
      throw new UouoAccountError(`Uouo Work returned HTTP ${response.status}${detail} at ${path}.`, 'UOUO_API_FAILED', {
        transient: response.status >= 500 || response.status === 408,
      })
    }
    let payload: unknown
    try { payload = await response.json() }
    catch (error) { throw new UouoAccountError(`Uouo Work returned invalid JSON at ${path}.`, 'UOUO_RESPONSE_INVALID', { cause: error }) }
    const parsed = schema.safeParse(payload)
    if (!parsed.success) throw new UouoAccountError(`Uouo Work returned invalid data at ${path}.`, 'UOUO_RESPONSE_INVALID')
    return parsed.data
  }

  /** Confirm a 401 really means the Platform grant expired before clearing stored credentials.
   * A single path-level 401 must not sign out the whole Harness account and flash a login dialog.
   * @param token - bearer token from the failed request.
   * @param failedPath - request path that returned 401.
   * @returns true only when a lightweight authenticated probe also reports 401.
   */
  private async isSessionUnauthorized(token: string, failedPath: string): Promise<boolean> {
    if (this.lifetime.signal.aborted || failedPath === '/api/v1/harness/avatar') return true
    try {
      const probe = await fetch(new URL(`${this.apiPathPrefix}/api/v1/harness/avatar`, this.origin), {
        headers: bearerHeaders(token),
        redirect: 'error',
        signal: AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(Math.min(this.requestTimeout, 5_000))]),
      })
      await probe.arrayBuffer()
      return probe.status === 401
    } catch {
      return false
    }
  }

  private async readPlatformErrorCode(response: Response): Promise<string | undefined> {
    let payload: unknown
    try { payload = await response.json() }
    catch (_invalidErrorEnvelope) {
      // The HTTP status remains actionable when the service omits its JSON error envelope.
      return undefined
    }
    return platformErrorCode(payload)
  }

  private clearModelCatalogState(): void {
    this.modelCatalogCache.clear()
    this.modelCatalogRetryAt.clear()
    this.modelCatalogLoads.clear()
  }

  private expireSession(token: string): void {
    const state = [...this.states.values()].find(candidate => candidate.session?.token === token)
    if (state === undefined) return
    this.withAccountKey(state.key, () => {
      this.cancelAttempt()
      this.clearLocalSession()
      void this.clearStoredSession(token).catch((error: unknown) => {
        this.ctx.logger.error(`uouowork-account: expired session credential could not be removed (${errorName(error)})`)
      })
      this.changed()
      this.emitSignedOut()
    })
  }

  private emitSignedOut(): void {
    try {
      this.ctx.emit('uouo-account/signed-out')
    } catch (error) {
      this.ctx.logger.warn(`uouowork-account: a sign-out listener failed (${errorName(error)})`)
    }
  }

  /** Keep the scoped-preference owner in sync with one account's active tenant. */
  private updatePreferenceScope(state: AccountState): void {
    const tenantId = state.activeTenantId
    this.preferenceScope = state.session === undefined || tenantId === null
      ? undefined
      : {
        userId: state.session.user.id,
        tenantId: state.tenants.some(tenant => tenant.tenantId === tenantId) ? tenantId : null,
        origin: this.origin,
      }
  }

  private selectTenant(tenantId: UouoTenantId | null): void {
    const state = this.currentState()
    if (this.activeTenantId === tenantId) {
      this.updatePreferenceScope(state)
      return
    }
    this.activeTenantId = tenantId
    const userId = state.userId
    this.updatePreferenceScope(state)
    if (userId !== undefined) this.invalidateUserAccess(userId)
    this.notifyWorkspaceAccessScopeChanged()
    try {
      this.ctx.emit('uouo-account/tenant-changed', tenantId)
    } catch (error) {
      this.ctx.logger.warn(`uouowork-account: a tenant-change listener failed (${errorName(error)})`)
    }
  }

  private clearLocalSession(): void {
    if (this.expiryTimer !== undefined) clearTimeout(this.expiryTimer)
    this.expiryTimer = undefined
    this.lifetime.abort(new UouoAccountError('The Uouo Work session ended.', 'UOUO_SIGN_IN_REQUIRED'))
    for (const controller of this.activeCalls) controller.abort(this.signedOutError())
    this.activeCalls.clear()
    this.session = undefined
    this.clearModelCatalogState()
    this.tenants = []
    this.selectTenant(null)
    this.loginAt = 0
  }

  /** Restore the local Desktop grant and every separately keyed Uouo user grant. */
  private async restoreStoredSession(): Promise<void> {
    await this.restoreCredentialSession(OWNER_ACCOUNT_KEY, this.ownerSessionCredentialKey)
    const userPrefix = `session-${this.originKey}-`
    const entries = await this.ctx.credentials.listRecords()
    for (const entry of entries) {
      if (credentialKeyScope(entry.key) !== 'uouowork-account' || entry.kind !== 'grant') continue
      const id = credentialKeyId(entry.key)
      if (!id.startsWith(userPrefix) || id === `session-${this.originKey}`) continue
      await this.restoreCredentialSession(undefined, entry.key)
    }
    await this.restoreSessionBindings()
    this.notifyWorkspaceAccessScopeChanged()
  }

  private async restoreCredentialSession(
    accountKey: string | undefined, key: ReturnType<typeof credentialKey>,
  ): Promise<void> {
    const record = await this.ctx.credentials.readRecord(key)
    if (record === undefined) return
    const parsed = record.kind === 'grant' ? storedSessionSchema.safeParse(record.payload) : undefined
    const valid = parsed !== undefined && parsed.success && parsed.data.origin === this.origin && parsed.data.expiresAt > Date.now()
    if (!valid) {
      await this.ctx.credentials.deleteRecord(key)
      this.ctx.logger.warn('uouowork-account: a stored Uouo session was invalid or expired and has been removed')
      return
    }
    const stored = parsed.data
    const userId = brandString<UouoUserId>(stored.user.id)
    const targetKey = accountKey ?? accountKeyForUser(userId)
    const expectedKey = this.credentialKeyForState(createAccountState(targetKey, userIdFromAccountKey(targetKey)))
    if (expectedKey !== key || (targetKey === OWNER_ACCOUNT_KEY && accountKey !== OWNER_ACCOUNT_KEY)) {
      this.ctx.logger.warn('uouowork-account: a stored Uouo grant did not match its account-specific record and was ignored')
      return
    }
    if (targetKey !== OWNER_ACCOUNT_KEY && userIdFromAccountKey(targetKey) !== userId) {
      this.ctx.logger.warn('uouowork-account: a stored Uouo grant user did not match its account-specific record and was ignored')
      return
    }
    const session: LoginSession = {
      token: stored.token,
      expiresAt: stored.expiresAt,
      user: {
        id: brandString<UouoUserId>(stored.user.id),
        email: stored.user.email,
        name: stored.user.name,
        ...(stored.user.matrixUsername === undefined ? {} : { matrixUsername: stored.user.matrixUsername }),
      },
    }
    this.withAccountKey(targetKey, () => {
      this.lifetime = new AbortController()
      this.session = session
      this.tenants = stored.tenants.map(tenant => ({
        tenantId: brandString<UouoTenantId>(tenant.tenantId),
        name: tenant.name,
        status: 'active',
        ...(tenant.tenantSlug === undefined ? {} : { tenantSlug: tenant.tenantSlug }),
        ...(tenant.role === undefined ? {} : { role: tenant.role }),
      }))
      this.activeTenantId = stored.activeTenantId === null ? null : brandString<UouoTenantId>(stored.activeTenantId)
      this.updatePreferenceScope(this.currentState())
      this.loginAt = Date.now()
      this.scheduleExpiry(session)
      this.changed()
      void this.refreshRestoredTenants(session)
    })
  }

  /** Refresh cached memberships without making a temporary API outage look like sign-out. */
  private async refreshRestoredTenants(session: LoginSession): Promise<void> {
    try {
      const tenants = await this.fetchTenants(session.token, this.lifetime.signal)
      if (this.session !== session) return
      await this.restoreSessionBindings()
      if (this.session !== session) return
      this.tenants = tenants
      if (this.activeTenantId === null || !tenants.some(item => item.tenantId === this.activeTenantId)) {
        this.selectTenant(tenants[0]?.tenantId ?? null)
      }
      await this.persistCurrentSession(session, tenants, this.activeTenantId)
      this.changed()
    } catch (error) {
      if (this.session === session && !this.lifetime.signal.aborted) {
        this.ctx.logger.warn(`uouowork-account: restored session memberships could not be refreshed (${errorName(error)})`)
      }
    }
  }

  /** Save the bearer and its safe account/tenant snapshot through the credential provider. */
  private async writeSessionCredential(
    session: LoginSession, tenants: readonly UouoTenant[], activeTenantId: UouoTenantId | null,
  ): Promise<void> {
    const payload = this.sessionCredentialPayload(session, tenants, activeTenantId)
    await this.enqueueCredentialWrite(async () => {
      await this.ctx.credentials.modifyRecord(this.sessionCredentialKey, () => Promise.resolve({ kind: 'grant', payload }))
    }).catch((error: unknown) => {
      throw new UouoAccountError('Uouo Work session could not be saved. Check the local credential store and retry sign-in.',
        'UOUO_CREDENTIAL_STORAGE_FAILED', { cause: error })
    })
  }

  /** Persist tenant changes only if the same account session is still active. */
  private async persistCurrentSession(
    session: LoginSession, tenants: readonly UouoTenant[], activeTenantId: UouoTenantId | null,
  ): Promise<void> {
    await this.enqueueCredentialWrite(async () => {
      if (this.session !== session) return
      const payload = this.sessionCredentialPayload(session, tenants, activeTenantId)
      await this.ctx.credentials.modifyRecord(this.sessionCredentialKey, () => Promise.resolve({ kind: 'grant', payload }))
    }).catch((error: unknown) => {
      throw new UouoAccountError('Uouo Work session could not be updated in the local credential store.',
        'UOUO_CREDENTIAL_STORAGE_FAILED', { cause: error })
    })
  }

  /** Remove one stored grant without deleting a newer session written by this service. */
  private async clearStoredSession(expectedToken?: string): Promise<void> {
    await this.enqueueCredentialWrite(async () => {
      const record = await this.ctx.credentials.readRecord(this.sessionCredentialKey)
      if (record === undefined) return
      if (expectedToken !== undefined && record.kind === 'grant') {
        const current = storedSessionSchema.safeParse(record.payload)
        if (current.success && current.data.token !== expectedToken) return
      }
      await this.ctx.credentials.deleteRecord(this.sessionCredentialKey)
    })
  }

  /** Serialize account-store mutations so an old sign-out cannot erase a newer login. */
  private enqueueCredentialWrite(write: () => Promise<void>): Promise<void> {
    const pending = this.credentialWriteTail.then(write)
    this.credentialWriteTail = pending.catch((error: unknown) => {
      this.recoverCredentialQueue(error)
    })
    return pending
  }

  /** Let the caller report a failed write while allowing later account-store operations to run. */
  private recoverCredentialQueue(_error: unknown): undefined {
    // Callers report the original write failure; the resolved tail permits later store operations.
    return undefined
  }

  private sessionCredentialPayload(
    session: LoginSession, tenants: readonly UouoTenant[], activeTenantId: UouoTenantId | null,
  ): StoredLoginSession {
    return {
      version: 1,
      origin: this.origin,
      token: session.token,
      expiresAt: session.expiresAt,
      user: {
        id: session.user.id,
        email: session.user.email,
        name: session.user.name,
        ...(session.user.matrixUsername === undefined ? {} : { matrixUsername: session.user.matrixUsername }),
      },
      tenants: tenants.map(tenant => ({
        tenantId: tenant.tenantId,
        name: tenant.name,
        ...(tenant.tenantSlug === undefined ? {} : { tenantSlug: tenant.tenantSlug }),
        ...(tenant.role === undefined ? {} : { role: tenant.role }),
        status: 'active',
      })),
      activeTenantId,
    }
  }

  private cancelAttempt(attempt: LoginAttempt | undefined = this.attempt): void {
    if (attempt === undefined) return
    this.removeAttempt(attempt)
    attempt.controller.abort()
  }

  private removeAttempt(attempt: LoginAttempt): void {
    this.loginAttempts.delete(attempt.state)
    this.withAccountKey(attempt.accountKey, () => {
      const state = this.currentState()
      if (state.activeAttemptState === attempt.state) state.activeAttemptState = undefined
    })
  }

  private requireSession(): LoginSession {
    this.ensureOpen()
    const session = this.session
    if (session === undefined) throw new UouoAccountError('Sign in to Uouo Work to use tenant models.', 'UOUO_SIGN_IN_REQUIRED')
    if (session.expiresAt <= Date.now()) {
      this.expireSession(session.token)
      throw this.signedOutError()
    }
    return session
  }

  private ensureOpen(): void {
    if (this.closed) throw new UouoAccountError('The Uouo Work account service is closed.', 'UOUO_CLOSED')
  }

  private signedOutError(): UouoAccountError {
    return new UouoAccountError('The Uouo Work account is signed out. Sign in again to continue.', 'UOUO_SIGN_IN_REQUIRED')
  }

  private async loadLastLoginEmail(): Promise<string | undefined> {
    try {
      return (await this.loginHintTableReady).get(this.loginHintKey())
    } catch (error) {
      this.ctx.logger.warn(`uouowork-account: last login email could not be read (${errorName(error)})`)
      return undefined
    }
  }

  private async rememberLastLoginEmail(email: string): Promise<void> {
    const parsed = loginHintEmailSchema.safeParse(email)
    if (!parsed.success) {
      this.ctx.logger.warn('uouowork-account: Uouo profile email was invalid and was not remembered')
      return
    }
    try {
      await (await this.loginHintTableReady).put(this.loginHintKey(), parsed.data)
    } catch (error) {
      this.ctx.logger.warn(`uouowork-account: last login email could not be saved (${errorName(error)})`)
    }
  }

  private loginHintKey(): string {
    const userId = this.currentState().userId
    return userId === undefined ? LAST_LOGIN_EMAIL_KEY : loginHintKeyForUser(userId)
  }

  private unboundSessionError(): UouoAccountError {
    return new UouoAccountError('This Session has no Uouo tenant binding. Start a new task after signing in.', 'UOUO_SESSION_UNBOUND')
  }

  private snapshot(): UouoAccountSnapshot {
    const attempt = this.attempt
    return {
      status: this.session === undefined ? 'signed-out' : 'signed-in',
      user: this.session?.user ?? null,
      tenants: this.tenants.map(tenant => ({ ...tenant })),
      activeTenantId: this.activeTenantId,
      attempt: attempt === undefined ? null : {
        id: attempt.id, phase: attempt.phase,
        ...(attempt.message === undefined ? {} : { message: attempt.message }),
      },
    }
  }

  private changed(): void {
    for (const listener of this.listeners) listener()
  }
}

function header(request: WebAuthRequest, name: string): string | undefined {
  const value = request.headers instanceof Headers ? request.headers.get(name) : request.headers[name]
  return typeof value === 'string' ? value : undefined
}

/** Default service export for Cordis. */
export default UouoWorkAccount

function isDirectExecutableCapability(capability: UouoCapability): boolean {
  if (!capability.executable || !DIRECT_EXECUTABLE_CAPABILITY_IDS.has(capability.id)) return false
  return capability.sideEffect === 'read_only'
    ? capability.confirmationPolicy === 'none' && !capability.requiresConfirmation
    : DIRECT_WRITE_CAPABILITY_IDS.has(capability.id)
      && (capability.confirmationPolicy === 'user_confirmation'
        || capability.confirmationPolicy === 'always_user_confirmation'
        || (capability.confirmationPolicy === 'human_approval' && DIRECT_HUMAN_APPROVAL_CAPABILITY_IDS.has(capability.id)))
}

function taskSummary(data: z.infer<typeof taskHandoffEnvelopeSchema>['data']): UouoAgentTaskSummary {
  return {
    taskId: data.task_id, title: data.title, status: data.status,
    createdAt: data.created_at, updatedAt: data.updated_at,
    ...(data.domain === undefined ? {} : { domain: data.domain }),
    ...(data.plan === undefined ? {} : {
      plan: data.plan === null ? null : {
        version: data.plan.version, status: data.plan.status, stepCount: data.plan.step_count,
      },
    }),
    ...(data.run_status === undefined ? {} : { runStatus: data.run_status }),
    ...(data.approval === undefined ? {} : { approval: data.approval === null ? null : { ...data.approval } }),
    ...(data.activity === undefined ? {} : { activity: {
      outcomes: data.activity.outcomes.map(outcome => ({
        type: outcome.type, summary: outcome.summary, createdAt: outcome.created_at,
      })),
      receipts: data.activity.receipts.map(receipt => ({
        system: receipt.system, documentNumber: receipt.document_number,
        status: receipt.status, occurredAt: receipt.occurred_at,
      })),
    } }),
  }
}
