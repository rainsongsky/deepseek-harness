import type { ProductEvent } from '@deepseek-ai/dsh-client-product-analytics/types'
/** Native welcome operations using the shared Web authentication and RPC APIs. */

import { randomUUID } from 'node:crypto'
import WebSocket from 'ws'
import { brandString } from '@deepseek-ai/dsh-brand'
import { parseRemoteStreamServerMessage, REMOTE_STREAM_MUX_PATH } from '@deepseek-ai/dsh-api-gateway/stream-protocol'
import type { UouoAccountSnapshot, UouoHostConnection, UouoHostConnectionId, UouoHostDirectory, UouoLoginAttemptId, UouoLoginRequest, UouoLogoutResult, UouoOfficeSessionHandoff, UouoTenantId, UouoUserId } from '@deepseek-ai/dsh-uouowork-account/types'

/** Metadata needed before the native entry or workspace becomes visible. */
export interface WelcomeState {
  readonly loggedIn: boolean
  readonly hasApiKey: boolean
  readonly writable: boolean
  readonly localePreference: string | null
  /** Effective Host theme preference; absent or invalid optional theme settings use system appearance. */
  readonly themePreference: 'light' | 'dark' | 'system'
}

/** Narrow operations available to the native welcome flow. */
export interface DesktopWelcomeBackend {
  /** @returns the current Host policy; every read observes live configuration. */
  analyticsEnabled(): Promise<boolean>
  readonly account: DesktopUouoAccountBackend
  /** @param event - desktop-owned fields. @returns after local Host intake. */
  report(event: ProductEvent): Promise<void>
  /** @returns Configured-key presence and the shared language and theme preferences, without credential values. */
  read(): Promise<WelcomeState>
  /** @returns The saved UI language without account or provider requests. */
  readLocalePreference(): Promise<string | null>
  /**
   * @param apiKey - User-entered official provider key.
   * @returns A safe write outcome without provider diagnostics.
   */
  save(apiKey: string): Promise<{ ok: boolean }>
}

/** Native read, login and logout operations over the Host-owned Uouo account Remote. */
export interface DesktopUouoAccountBackend {
  /** @returns validated origin used by Uouo Office and authorization windows. */
  getServiceOrigin(): Promise<string>
  /** @returns a validated one-use Uouo Work session grant for the Office view. */
  createOfficeSessionHandoff(): Promise<UouoOfficeSessionHandoff>
  /** @returns current identity and tenant snapshot, without the Platform bearer. */
  getSnapshot(): Promise<UouoAccountSnapshot>
  /** @param tenantId - optional tenant requested by the authorize page. @returns PKCE request with a loopback callback. */
  startLogin(tenantId?: UouoTenantId): Promise<UouoLoginRequest>
  /** @param tenantId - active tenant to preserve. @returns PKCE request requiring fresh credentials for the same account. */
  startHostLinkReauthentication(tenantId: UouoTenantId): Promise<UouoLoginRequest>
  /** @param attemptId - pending login to cancel. @returns current safe account state. */
  cancelLogin(attemptId: UouoLoginAttemptId): Promise<UouoAccountSnapshot>
  /** @returns local sign-out result after all model calls have been aborted. */
  logout(): Promise<UouoLogoutResult>
  /** @param tenantId - active tenant membership. @returns updated account state. */
  switchTenant(tenantId: UouoTenantId): Promise<UouoAccountSnapshot>
  /** @returns validated linked Hosts and account-wide target selection for the active tenant. */
  getHostDirectory(): Promise<UouoHostDirectory>
  /** @param hostId - linked Host to select for the active tenant. @returns the saved selection. */
  selectHostConnection(hostId: UouoHostConnectionId): Promise<UouoHostConnectionId>
  /** @returns only origins in the signed-in account's active-tenant Host registry. */
  listHostEndpoints(): Promise<readonly string[]>
  /** @param listener - safe snapshot recipient. @param failed - stream transport failure. @returns stream disposer. */
  watch(listener: (state: UouoAccountSnapshot) => void, failed: () => void): () => void
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Decode a Host account response received over the native HTTP boundary. */
function uouoSnapshot(value: unknown): UouoAccountSnapshot {
  if (!object(value) || (value.status !== 'signed-in' && value.status !== 'signed-out')
    || !Array.isArray(value.tenants) || !(value.activeTenantId === null || typeof value.activeTenantId === 'string')) {
    throw new Error('desktop welcome: invalid Uouo Work account snapshot')
  }
  const tenants = value.tenants.map((tenant): UouoAccountSnapshot['tenants'][number] => {
    if (!object(tenant) || typeof tenant.tenantId !== 'string' || typeof tenant.name !== 'string' || tenant.status !== 'active'
      || (tenant.tenantSlug !== undefined && typeof tenant.tenantSlug !== 'string')
      || (tenant.role !== undefined && typeof tenant.role !== 'string')) {
      throw new Error('desktop welcome: invalid Uouo Work tenant')
    }
    return { tenantId: brandString<UouoTenantId>(tenant.tenantId), name: tenant.name, status: 'active',
      ...(typeof tenant.tenantSlug === 'string' ? { tenantSlug: tenant.tenantSlug } : {}),
      ...(typeof tenant.role === 'string' ? { role: tenant.role } : {}) }
  })
  let user: UouoAccountSnapshot['user'] = null
  if (value.user !== null) {
    if (!object(value.user) || typeof value.user.id !== 'string' || typeof value.user.email !== 'string'
      || typeof value.user.name !== 'string'
      || (value.user.matrixUsername !== undefined && typeof value.user.matrixUsername !== 'string')) {
      throw new Error('desktop welcome: invalid Uouo Work user')
    }
    user = { id: brandString<UouoUserId>(value.user.id), email: value.user.email, name: value.user.name,
      ...(typeof value.user.matrixUsername === 'string' ? { matrixUsername: value.user.matrixUsername } : {}) }
  }
  let attempt: UouoAccountSnapshot['attempt'] = null
  if (value.attempt !== null) {
    if (!object(value.attempt) || typeof value.attempt.id !== 'string'
      || (value.attempt.phase !== 'waiting' && value.attempt.phase !== 'exchanging' && value.attempt.phase !== 'failed')
      || (value.attempt.message !== undefined && typeof value.attempt.message !== 'string')) {
      throw new Error('desktop welcome: invalid Uouo Work login attempt')
    }
    attempt = { id: brandString<UouoLoginAttemptId>(value.attempt.id), phase: value.attempt.phase,
      ...(typeof value.attempt.message === 'string' ? { message: value.attempt.message } : {}) }
  }
  return { status: value.status, user, tenants, activeTenantId: value.activeTenantId === null
    ? null : brandString<UouoTenantId>(value.activeTenantId), attempt }
}

function uouoOrigin(value: unknown): string {
  if (typeof value !== 'string') throw new Error('desktop welcome: invalid Uouo Work origin')
  let url: URL
  try { url = new URL(value) }
  catch { throw new Error('desktop welcome: invalid Uouo Work origin') }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash
    || !(url.protocol === 'https:' || (loopback && url.protocol === 'http:'))) {
    throw new Error('desktop welcome: invalid Uouo Work origin')
  }
  return url.origin
}

/** Connect Desktop-owned authentication controls to the Uouo account Remote. */
function desktopUouoAccountBackend(
  hostOrigin: string,
  callbackOrigin: string,
  invoke: (request: { namespace: string; method: string; args: Record<string, unknown> }, signal?: AbortSignal) => Promise<unknown>,
  cookie: string,
): DesktopUouoAccountBackend {
  const call = async (method: string, args: Record<string, unknown> = {}, signal?: AbortSignal): Promise<unknown> =>
    invoke({ namespace: 'uouoworkAccount', method, args }, signal)
  const getServiceOrigin = async (): Promise<string> => uouoOrigin(await call('getServiceOrigin'))
  const startAuthorization = async (
    method: 'startLogin' | 'startHostLinkReauthentication',
    args: Record<string, unknown>,
  ): Promise<UouoLoginRequest> => {
    const value = await call(method, args)
    if (!object(value) || typeof value.attemptId !== 'string' || typeof value.authorizeUrl !== 'string'
      || typeof value.redirectUri !== 'string') throw new Error('desktop welcome: invalid Uouo Work login request')
    const attemptId = brandString<UouoLoginAttemptId>(value.attemptId)
    try {
      const serviceOrigin = await getServiceOrigin()
      const authorizeUrl = new URL(value.authorizeUrl)
      const redirectUri = new URL(value.redirectUri)
      if (authorizeUrl.origin !== serviceOrigin || authorizeUrl.username || authorizeUrl.password
        || redirectUri.origin !== callbackOrigin || redirectUri.pathname !== '/uouo/oauth/callback'
        || redirectUri.username || redirectUri.password || redirectUri.search || redirectUri.hash) {
        throw new Error('desktop welcome: rejected Uouo Work login destination')
      }
      return { attemptId, authorizeUrl: authorizeUrl.href, redirectUri: redirectUri.href }
    } catch (error) {
      await call('cancelLogin', { attemptId }).catch((cancelError: unknown) => {
        console.error('desktop welcome: pending Uouo Work login could not be cleared',
          cancelError instanceof Error ? cancelError.name : 'non-error rejection')
      })
      throw error
    }
  }
  return {
    getServiceOrigin,
    async createOfficeSessionHandoff() {
      const value = await call('createOfficeSessionHandoff')
      if (!object(value) || typeof value.ticket !== 'string' || !/^[A-Za-z0-9_-]{43}$/u.test(value.ticket)
        || typeof value.verifier !== 'string' || !/^[A-Za-z0-9_-]{43}$/u.test(value.verifier)
        || typeof value.expiresAt !== 'string' || !Number.isFinite(Date.parse(value.expiresAt))
        || Date.parse(value.expiresAt) <= Date.now()) {
        throw new Error('desktop welcome: invalid Office session handoff')
      }
      return { ticket: value.ticket, verifier: value.verifier, expiresAt: value.expiresAt }
    },
    getSnapshot: async () => uouoSnapshot(await call('getSnapshot')),
    async startLogin(tenantId) {
      return startAuthorization('startLogin', tenantId === undefined ? {} : { tenantId })
    },
    async startHostLinkReauthentication(tenantId) {
      return startAuthorization('startHostLinkReauthentication', { tenantId })
    },
    async cancelLogin(attemptId) {
      await call('cancelLogin', { attemptId })
      return uouoSnapshot(await call('getSnapshot'))
    },
    async logout() {
      const value = await call('logout')
      if (!object(value) || (value.revocation !== 'confirmed' && value.revocation !== 'unconfirmed' && value.revocation !== 'no-session')) {
        throw new Error('desktop welcome: invalid Uouo Work logout result')
      }
      return { state: uouoSnapshot(value.state), revocation: value.revocation }
    },
    async switchTenant(tenantId) { return uouoSnapshot(await call('switchTenant', { tenantId })) },
    async getHostDirectory() {
      const snapshot = uouoSnapshot(await call('getSnapshot'))
      if (snapshot.status !== 'signed-in' || snapshot.user === null || snapshot.activeTenantId === null) {
        return { hosts: [], activeHostId: null }
      }
      const value: unknown = await call('listHostConnections', { userId: snapshot.user.id, tenantId: snapshot.activeTenantId })
      if (!object(value) || !Array.isArray(value.hosts) || value.hosts.length > 64
        || !(value.activeHostId === null || typeof value.activeHostId === 'string')) {
        throw new Error('desktop welcome: invalid Host registry')
      }
      const hosts = value.hosts.map((host: unknown): UouoHostConnection => {
        if (!object(host) || typeof host.id !== 'string' || typeof host.name !== 'string'
          || (host.kind !== 'cloud' && host.kind !== 'desktop') || typeof host.updatedAt !== 'string') {
          throw new Error('desktop welcome: invalid Host registry entry')
        }
        return { id: brandString<UouoHostConnectionId>(host.id), name: host.name, endpoint: uouoOrigin(host.endpoint),
          kind: host.kind, updatedAt: host.updatedAt }
      })
      if (value.activeHostId !== null && !hosts.some(host => host.id === value.activeHostId)) {
        throw new Error('desktop welcome: selected Host is missing from the registry')
      }
      return { hosts, activeHostId: value.activeHostId === null ? null : brandString<UouoHostConnectionId>(value.activeHostId) }
    },
    async selectHostConnection(hostId) {
      const snapshot = uouoSnapshot(await call('getSnapshot'))
      if (snapshot.status !== 'signed-in' || snapshot.user === null || snapshot.activeTenantId === null) {
        throw new Error('desktop welcome: Host selection requires an active account')
      }
      const value: unknown = await call('selectHostConnection', {
        userId: snapshot.user.id, tenantId: snapshot.activeTenantId, hostId,
      })
      if (typeof value !== 'string' || value !== hostId) throw new Error('desktop welcome: invalid Host selection result')
      return brandString<UouoHostConnectionId>(value)
    },
    async listHostEndpoints() {
      const directory = await this.getHostDirectory()
      return directory.hosts.map(host => host.endpoint)
    },
    watch(listener, failed) {
      let closed = false
      let socket: WebSocket | undefined
      let retry: ReturnType<typeof setTimeout> | undefined
      const connect = (): void => {
        if (closed) return
        const streamId = randomUUID()
        const url = new URL(REMOTE_STREAM_MUX_PATH, hostOrigin)
        url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
        socket = new WebSocket(url, { headers: { cookie, origin: hostOrigin }, maxPayload: 65_536 })
        socket.on('open', () => socket?.send(JSON.stringify({ type: 'open', streamId, endpoint: 'uouoworkAccount/watch', payload: { args: {} } })))
        socket.on('message', (data) => {
          try {
            const bytes = Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data)
            const frame = parseRemoteStreamServerMessage(bytes.toString('utf8'))
            if (frame.streamId !== streamId) return
            if (frame.type === 'item' && object(frame.value) && frame.value.type === 'snapshot') listener(uouoSnapshot(frame.value.state))
            else if (frame.type === 'error' || frame.type === 'end') socket?.close()
          } catch { socket?.close() }
        })
        socket.on('error', () => socket?.close())
        socket.on('close', () => {
          if (closed) return
          failed()
          retry = setTimeout(connect, 1000)
        })
      }
      connect()
      return () => { closed = true; clearTimeout(retry); socket?.close() }
    },
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Connect the native HTTP client to the Desktop Host; every request sends `cookie` explicitly and uses no cookie jar.
 * @param hostUrl - URL of the running Desktop Host; only its origin is used.
 * @param cookie - Desktop-private authentication header for this owned Host.
 * @param send - HTTP client for Host requests.
 * @returns metadata reads and write-only credential operations over standard RPC.
 */
export function connectDesktopWelcome(
  hostUrl: string,
  cookie: string,
  send: (input: string, init?: RequestInit) => Promise<Response> = fetch,
  callbackOrigin = new URL(hostUrl).origin,
): DesktopWelcomeBackend {
  const origin = new URL(hostUrl).origin
  const callback = uouoOrigin(callbackOrigin)
  if (!callback.startsWith('http://')) throw new Error('desktop welcome: OAuth callback must use a loopback HTTP origin')
  const invoke = async (
    request: { namespace: string; method: string; args: Record<string, unknown> },
    signal?: AbortSignal,
  ): Promise<unknown> => {
    const rpcId = randomUUID()
    const method = `${request.namespace}/${request.method}`
    const response = await send(new URL(`/api/${method}`, origin).href, {
      method: 'POST', redirect: 'error', ...(signal === undefined ? {} : { signal }),
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ type: 'client-request', rpcId, method, payload: { args: request.args } }),
    })
    if (!response.ok) throw new Error('desktop welcome: Web request failed')
    const envelope: unknown = await response.json()
    if (!record(envelope) || envelope.type !== 'server-response' || envelope.rpcId !== rpcId
      || !record(envelope.result) || envelope.result.ok !== true) {
      throw new Error('desktop welcome: Web RPC failed')
    }
    return envelope.result.value
  }
  const account = desktopUouoAccountBackend(origin, callback, invoke, cookie)
  const settingsAndReference = async () => {
    const settings = await invoke({ namespace: 'settings', method: 'describe', args: {} })
    if (!record(settings) || !Array.isArray(settings.namespaces)) throw new Error('desktop welcome: missing settings namespaces')
    const official: unknown = settings.namespaces.find((item: unknown) => record(item) && item.ns === 'llm-deepseek')
    if (official === undefined) return { settings: { namespaces: settings.namespaces }, ref: undefined }
    if (!record(official) || !record(official.value) || typeof official.value.apiKeyEnv !== 'string') {
      throw new Error('desktop welcome: missing official DeepSeek credential reference')
    }
    return { settings: { namespaces: settings.namespaces }, ref: official.value.apiKeyEnv }
  }
  const localePreference = (namespaces: unknown[]): string | null => {
    const locale: unknown = namespaces.find((item: unknown) => record(item) && item.ns === 'locale')
    if (!record(locale) || !record(locale.value)
      || (locale.value.preference !== undefined && typeof locale.value.preference !== 'string')) {
      throw new Error('desktop welcome: invalid locale preference')
    }
    return locale.value.preference ?? null
  }
  const themePreference = (namespaces: unknown[]): WelcomeState['themePreference'] => {
    const theme = namespaces.find(item => record(item) && item.ns === 'ui-theme')
    if (theme === undefined) return 'system'
    const preference = record(theme) && record(theme.value) ? theme.value.preference : undefined
    if (preference === 'light' || preference === 'dark' || preference === 'system') return preference
    console.warn('desktop appearance: invalid Host theme preference; using system appearance')
    return 'system'
  }
  const read = async (): Promise<WelcomeState> => {
    const { settings, ref } = await settingsAndReference()
    const providers = await invoke({ namespace: 'llm', method: 'listConfigurableProviders', args: {} })
    if (!Array.isArray(providers)) throw new Error('desktop welcome: invalid provider directory')
    const namespaces = settings.namespaces
    const refs = providers.flatMap((provider: unknown) => {
      if (!record(provider) || typeof provider.settingsNs !== 'string' || !Array.isArray(provider.settingsPath)) {
        throw new Error('desktop welcome: invalid provider settings address')
      }
      const namespace: unknown = namespaces.find((item: unknown) => record(item) && item.ns === provider.settingsNs)
      let value: unknown = record(namespace) ? namespace.value : undefined
      for (const key of provider.settingsPath as unknown[]) {
        if (typeof key !== 'string') throw new Error('desktop welcome: invalid provider settings path')
        value = record(value) ? value[key] : undefined
      }
      return record(value) && typeof value.apiKeyEnv === 'string' ? [value.apiKeyEnv] : []
    })
    const unique = [...new Set([...(ref === undefined ? [] : [ref]), ...refs])]
    const states: Record<string, unknown> = {}
    // credentials.describe accepts at most 64 references per request.
    for (let offset = 0; offset < unique.length; offset += 64) {
      const batch = await invoke({ namespace: 'credentials', method: 'describe', args: { refs: unique.slice(offset, offset + 64) } })
      if (!record(batch)) throw new Error('desktop welcome: invalid credential metadata')
      Object.assign(states, batch)
    }
    if (ref !== undefined && !record(states[ref])) throw new Error('desktop welcome: missing credential metadata')
    return {
      loggedIn: (await account.getSnapshot()).status === 'signed-in',
      hasApiKey: Object.values(states).some(value => record(value) && value.configured === true),
      writable: ref !== undefined && record(states[ref]) && states[ref].writable === true,
      localePreference: localePreference(namespaces),
      themePreference: themePreference(namespaces),
    }
  }
  return {
    account,
    read,
    async analyticsEnabled() {
      const enabled = await invoke({ namespace: 'productAnalytics', method: 'enabled', args: {} }, AbortSignal.timeout(1000))
      if (typeof enabled !== 'boolean') throw new Error('desktop analytics: invalid collection policy')
      return enabled
    },
    async report(event) { await invoke({ namespace: 'productAnalytics', method: 'report', args: { event } }, AbortSignal.timeout(1000)) },
    async readLocalePreference() {
      const settings = await invoke({ namespace: 'settings', method: 'describe', args: {} })
      if (!record(settings) || !Array.isArray(settings.namespaces)) throw new Error('desktop welcome: missing settings namespaces')
      return localePreference(settings.namespaces)
    },
    async save(apiKey) {
      if (!/^[\x21-\x7e]+$/.test(apiKey)) return { ok: false }
      try {
        const { ref } = await settingsAndReference()
        if (ref === undefined) return { ok: false }
        await invoke({ namespace: 'credentials', method: 'set', args: { ref, value: apiKey } })
        return { ok: true }
      } catch {
        // Provider diagnostics may contain credentials; the native form owns failure copy.
        return { ok: false }
      }
    },
  }
}
