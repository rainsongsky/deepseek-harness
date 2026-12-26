/** Uouo Work account, tenant, and Office/Agent mode controls. */
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { brandString } from '@deepseek-ai/dsh-brand'
import { buildPlatformLogoutUrl, tryDesktopUouoLogout } from './logout-handoff.ts'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
// Type-only: supplies the remoteAccess Client service merge.
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {
  UouoAccountPreferences, UouoAccountSnapshot, UouoAccountUpdate, UouoLoginRequest,
  UouoHostConnectionId, UouoLoginAttemptId, UouoTenantId, UouoUserId, UouoWorkPage,
} from '@deepseek-ai/dsh-uouowork-account/types'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import type { UiWorkspace } from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { ThemeSnapshot } from '@deepseek-ai/dsh-client-ui-theme/client'
import type { UouoAccountUiState } from './account-ui.ts'
import { AccountMenu, type AccountMenuInjected, type AccountMenuPreferences, type UouoOfficeAction } from './AccountMenu.tsx'
import { UouoWebLoginGate, type UouoWebLoginGateInjected } from './WebLoginGate.tsx'
import { HostConnectionsControl, type HostConnectionsControlInjected } from './HostConnectionsControl.tsx'
import { WorkspaceHeaderControls, type WorkspaceHeaderControlsInjected } from './WorkspaceHeaderControls.tsx'
import { UouoBrandMark, UouoBrandName, UouoHeroTitle, UouoSidebarBrandMark } from './UouoBrand.tsx'
import { en, zh, type UouoAccountKey } from './locales.ts'
import { createUouoLoginPageUrl } from './uouo-login-url.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Uouo Work identity, tenant, and mode controls. */
    'uouowork.account': UouoAccountKey
  }
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /** The signed-in Uouo Work identity or active tenant changed in this browser. @mode emit */
    'uouo-account/client-scope-changed'(scope: { readonly userId: string; readonly tenantId: string | null }): void
  }
}

interface DesktopUouoBridge {
  openOffice(action?: Exclude<UouoOfficeAction, 'spotlight-embed'>): Promise<string | undefined>
  openPage(page: UouoWorkPage): Promise<void>
  openAuthorization(authorizeUrl: string, redirectUri: string): Promise<void>
  closeAuthorization(): Promise<void>
  logout(): Promise<void>
  getLocalAgentTarget(): Promise<{ readonly enabled: boolean; readonly activeHostId: UouoHostConnectionId | null }>
  openHostAuthentication(url: string): Promise<void>
  openHost(endpoint: string): Promise<void>
}

function desktopBridge(): DesktopUouoBridge | undefined {
  return (globalThis as typeof globalThis & {
    dshDesktop?: { uouowork?: DesktopUouoBridge }
  }).dshDesktop?.uouowork
}

interface DesktopHostNavigationBridge {
  open(endpoint: string): Promise<void>
  openAuthentication(url: string): Promise<void>
  openOffice(action?: Exclude<UouoOfficeAction, 'spotlight-embed'>): Promise<void>
  logout(): Promise<void>
}

function desktopHostNavigationBridge(): DesktopHostNavigationBridge | undefined {
  return (globalThis as typeof globalThis & { dshHostNavigation?: DesktopHostNavigationBridge }).dshHostNavigation
}

function currentHostOrigin(): string | null {
  if (typeof window === 'undefined') return null
  if (window.location.protocol !== 'dsh-app:') return window.location.origin
  const streamBaseUrl = (globalThis as typeof globalThis & {
    __DSH_TRANSPORT__?: { readonly streamBaseUrl?: string }
  }).__DSH_TRANSPORT__?.streamBaseUrl
  if (streamBaseUrl === undefined) return null
  try { return new URL(streamBaseUrl, window.location.href).origin }
  catch { return null }
}

const NS = 'uouowork.account'
const TENANT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu

function isWebAgentClientSession(): boolean {
  if (typeof window === 'undefined') return false
  const query = new URLSearchParams(window.location.search)
  return query.get('dsh_client') === '1' && query.get('dsh_surface') === 'web'
}

function webAgentLaunchTenant(): string | null {
  if (typeof window === 'undefined') return null
  const query = new URLSearchParams(window.location.search)
  const tenants = query.getAll('tenant_id')
  const tenantId = tenants[0]
  return query.get('dsh_client') === '1'
    && query.get('dsh_surface') === 'web'
    && tenants.length === 1
    && tenantId !== undefined
    && TENANT_ID_PATTERN.test(tenantId)
    ? tenantId
    : null
}

function clearWebAgentLaunchTenant(): void {
  if (typeof window === 'undefined') return
  const url = new URL(window.location.href)
  if (url.searchParams.get('dsh_client') !== '1' || url.searchParams.get('dsh_surface') !== 'web'
    || !url.searchParams.has('tenant_id')) return
  url.searchParams.delete('tenant_id')
  try {
    window.history.replaceState(window.history.state, '', url)
  } catch (error) {
    console.warn('[uouowork-account] stale Web Agent tenant could not be removed from the URL', error)
  }
}

/** Services used to read account state and register topbar controls. */
export const inject = ['slots', 'locale', 'theme', 'sessions', 'uiWorkspace', 'remote', 'remote.uouoworkAccount', 'remote.session', 'remote.models', 'remoteAccess']

/** Register the Uouo account stream, product branding, and topbar account controls.
 * @param ctx - browser Client context with the account Remote and sidebar slots.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'uouowork-account: dictionaries')
  let pendingWebAgentTenant = webAgentLaunchTenant()
  const state = createSnapshotStore<UouoAccountUiState>({
    snapshot: null, loading: true, logoutPending: false, error: null, loginRequest: null, avatarSrc: null, avatarError: null,
  })
  const currentTheme = ctx.theme.getTheme()
  const preferences = createSnapshotStore<AccountMenuPreferences>(themePreferences(currentTheme))
  let preferenceSyncNotice: AccountMenuPreferences['syncNotice'] = null
  let preferenceRevision = 0
  let preferenceEpoch = 0
  let preferenceFieldRevision = { displayLanguage: 0, themeMode: 0 }
  let pendingPreferences = { displayLanguage: false, themeMode: false }
  let failedPreferences = { displayLanguage: false, themeMode: false }
  let localOnlyPreferences = { displayLanguage: false, themeMode: false }
  const publishPreferenceNotice = (notice: AccountMenuPreferences['syncNotice']): void => {
    preferenceSyncNotice = notice
    preferences.set(themePreferences(ctx.theme.getTheme(), notice))
  }
  ctx.effect(() => ctx.on('theme/change', (snapshot) => {
    preferences.set(themePreferences(snapshot, preferenceSyncNotice))
  }),
  'uouowork-account: theme preference mirror')
  const bridge = desktopBridge()
  const hostNavigationBridge = desktopHostNavigationBridge()
  const canOpenLocalHost = bridge !== undefined || hostNavigationBridge !== undefined
  const navigateToHost = async (endpoint: string, tenantId: UouoTenantId): Promise<void> => {
    const url = new URL('/', endpoint)
    url.searchParams.set('dsh_client', '1')
    url.searchParams.set('dsh_surface', 'web')
    url.searchParams.set('tenant_id', tenantId)
    if (bridge !== undefined) return bridge.openHost(url.href)
    if (hostNavigationBridge !== undefined) return hostNavigationBridge.open(url.href)
    window.location.assign(url.href)
  }
  const openHostAuthentication = async (url: string): Promise<void> => {
    if (bridge !== undefined) return bridge.openHostAuthentication(url)
    if (hostNavigationBridge !== undefined) return hostNavigationBridge.openAuthentication(url)
    const popup = window.open('about:blank', '_blank')
    if (popup === null) throw new Error('The Host authentication page was blocked by the browser.')
    popup.opener = null
    popup.location.replace(url)
  }
  const requestHostLinkReauthentication = async (tenantId: UouoTenantId): Promise<UouoLoginAttemptId> => {
    const popup = bridge === undefined && hostNavigationBridge === undefined
      ? window.open('about:blank', '_blank') : null
    if (bridge === undefined && hostNavigationBridge === undefined && popup === null) {
      throw new Error('The Uouo Work password verification page was blocked by the browser.')
    }
    if (popup !== null) popup.opener = null
    let attemptId: UouoLoginAttemptId | undefined
    try {
      const result = await ctx.remote.uouoworkAccount.startHostLinkReauthentication(tenantId)
      if (!result.ok) throw result.error
      const request = result.value
      attemptId = request.attemptId
      if (bridge !== undefined) await bridge.openAuthorization(request.authorizeUrl, request.redirectUri)
      else if (hostNavigationBridge !== undefined) await hostNavigationBridge.openAuthentication(request.authorizeUrl)
      else popup?.location.replace(request.authorizeUrl)
      return request.attemptId
    } catch (error) {
      if (popup !== null && !popup.closed) popup.close()
      if (attemptId !== undefined) {
        const cancellation = await ctx.remote.uouoworkAccount.cancelLogin(attemptId)
        if (!cancellation.ok) console.error('[uouowork-account] failed to cancel a reauthentication that could not be opened')
      }
      throw error
    }
  }
  const cancelHostLinkReauthentication = async (attemptId: UouoLoginAttemptId): Promise<void> => {
    const result = await ctx.remote.uouoworkAccount.cancelLogin(attemptId)
    if (!result.ok) throw result.error
    if (bridge !== undefined) await bridge.closeAuthorization()
  }
  let retryTenantLoad: (() => Promise<void>) | undefined
  const publish = (next: Partial<UouoAccountUiState>): void => {
    state.set({ ...state.getSnapshot(), ...next })
  }
  let listedAccountScope: string | null | undefined
  const hasVisibleSessionAncestor = (sessionId: NonNullable<ReturnType<UiWorkspace['currentSessionId']>>): boolean => {
    const list = ctx.sessions.list.getSnapshot()
    const visited = new Set<NonNullable<ReturnType<UiWorkspace['currentSessionId']>>>()
    let current = sessionId
    while (!visited.has(current)) {
      if (list.ids.includes(current)) return true
      visited.add(current)
      const parentId = list.byId[current]?.parentId ?? ctx.sessions.subagentAddress(current)?.parentSessionId
      if (parentId === undefined) return false
      current = parentId
    }
    return false
  }
  const clearMainSessionIfHidden = (accountScope: string | null): void => {
    if (listedAccountScope !== accountScope) return
    const currentSessionId = ctx.uiWorkspace.currentSessionId()
    if (currentSessionId === undefined || ctx.sessions.list.getSnapshot().phase !== 'ready') return
    if (!hasVisibleSessionAncestor(currentSessionId)) ctx.uiWorkspace.startSession()
  }
  const synchronizeSessionList = (snapshot: UouoAccountSnapshot | null): void => {
    let accountScope: string | null = null
    if (snapshot?.status === 'signed-in' && snapshot.user !== null) {
      accountScope = JSON.stringify([snapshot.user.id, snapshot.activeTenantId])
    }
    if (listedAccountScope === accountScope) return
    listedAccountScope = accountScope
    void ctx.sessions.refresh({ replaceCatalog: true }).then(() => {
      clearMainSessionIfHidden(accountScope)
    }).catch((error: unknown) => {
      console.error('[uouowork-account] tenant-scoped Session list refresh failed', error)
    })
  }

  const requestLogin = async (openBrowser: (url: string) => void): Promise<void> => {
    publish({ error: null, loginRequest: null })
    let request: UouoLoginRequest | undefined
    try {
      // The Gateway counts optional argument positions. Let Uouo Work select the tenant.
      const result = await ctx.remote.uouoworkAccount.startLogin(undefined)
      if (!result.ok) throw result.error
      const loginRequest = result.value
      request = loginRequest
      publish({ loginRequest, loading: false })
      if (bridge !== undefined) await bridge.openAuthorization(loginRequest.authorizeUrl, loginRequest.redirectUri)
      else openBrowser(createUouoLoginPageUrl(loginRequest.authorizeUrl))
    } catch (error) {
      if (bridge !== undefined && request !== undefined) {
        try { await bridge.closeAuthorization() }
        catch (_closeError) { /* The account error stays visible if the native view could not close. */ }
      }
      publish({ error: 'operation' })
      throw error
    }
  }

  const cancelLogin = async (): Promise<void> => {
    const current = state.getSnapshot()
    const attemptId = current.loginRequest?.attemptId ?? current.snapshot?.attempt?.id
    try {
      if (attemptId !== undefined) {
        const result = await ctx.remote.uouoworkAccount.cancelLogin(attemptId)
        if (!result.ok) throw new Error('account login cancellation was refused')
      }
    } finally {
      if (bridge !== undefined) await bridge.closeAuthorization()
    }
    publish({ loginRequest: null, error: null })
  }

  const reopenAuthorization = async (): Promise<void> => {
    const request = state.getSnapshot().loginRequest
    if (bridge === undefined || request === null) return
    try {
      await bridge.openAuthorization(request.authorizeUrl, request.redirectUri)
    } catch (error) {
      publish({ error: 'operation' })
      throw error
    }
  }

  const initializeTenantModelDefault = async (): Promise<void> => {
    const allowed = await new Promise<boolean>((resolve) => {
      const stopAccess = ctx.remoteAccess.whenAccess('models/initializeDefaultModel', () => {
        resolve(true)
        return () => {}
      })
      stopAccess()
      resolve(false)
    })
    if (!allowed) return
    try {
      await ctx.remote.models.initializeDefaultModel()
    } catch (error) {
      console.error('[uouowork-account] default model initialization failed', error)
    }
  }

  const initializedDefaultWorkspaceScopes = new Set<string>()
  const pendingDefaultWorkspaceInitializations = new Map<string, Promise<void>>()
  const initializeDefaultWorkspaceForScope = async (snapshot: UouoAccountSnapshot): Promise<void> => {
    if (snapshot.status !== 'signed-in' || snapshot.user === null || snapshot.activeTenantId === null) return
    const scope = JSON.stringify([snapshot.user.id, snapshot.activeTenantId])
    if (initializedDefaultWorkspaceScopes.has(scope)) return
    const pending = pendingDefaultWorkspaceInitializations.get(scope)
    if (pending !== undefined) return pending
    const initialization = (async () => {
      const workspace = await ctx.uiWorkspace.initializeDefaultWorkspace()
      if (workspace !== undefined) initializedDefaultWorkspaceScopes.add(scope)
    })()
    pendingDefaultWorkspaceInitializations.set(scope, initialization)
    try {
      await initialization
    } finally {
      if (pendingDefaultWorkspaceInitializations.get(scope) === initialization) {
        pendingDefaultWorkspaceInitializations.delete(scope)
      }
    }
  }

  const switchTenant = async (tenantId: UouoTenantId): Promise<void> => {
    publish({ error: null })
    try {
      const result = await ctx.remote.uouoworkAccount.switchTenant(tenantId)
      if (!result.ok) throw new Error('tenant switch was refused')
      clearWebAgentLaunchTenant()
      publish({ snapshot: result.value, error: null })
      synchronizeSessionList(result.value)
      await initializeDefaultWorkspaceForScope(result.value)
      await initializeTenantModelDefault()
    } catch (error) {
      publish({ error: 'tenant' })
      throw error
    }
  }

  const initializeSignedInAccount = async (): Promise<void> => {
    const tenantId = pendingWebAgentTenant
    pendingWebAgentTenant = null
    if (tenantId !== null) {
      try {
        await retryTenantLoad?.()
        const refreshed = state.getSnapshot().snapshot
        if (refreshed?.status !== 'signed-in' || !refreshed.tenants.some(tenant => tenant.tenantId === tenantId)) {
          throw new Error('the Web Agent tenant is not an active membership')
        }
        await switchTenant(brandString<UouoTenantId>(tenantId))
      } catch (error) {
        console.error('[uouowork-account] Web Agent tenant could not be selected', error)
        return
      }
      return
    }
    const snapshot = state.getSnapshot().snapshot
    if (snapshot !== null) await initializeDefaultWorkspaceForScope(snapshot)
    await initializeTenantModelDefault()
  }

  const logout = async (): Promise<void> => {
    publish({ error: null, logoutPending: true })
    try {
      if (!(await tryDesktopUouoLogout(bridge, hostNavigationBridge))) {
        const snapshot = state.getSnapshot().snapshot
        const email = snapshot?.status === 'signed-in' ? snapshot.user?.email : undefined
        const origin = await ctx.remote.uouoworkAccount.getServiceOrigin()
        if (!origin.ok) throw new Error('Uouo Work service origin was unavailable')
        const result = await ctx.remote.uouoworkAccount.logout()
        if (!result.ok) throw new Error('account logout was refused')
        window.location.assign(buildPlatformLogoutUrl(origin.value, email))
      }
    } catch (error) {
      publish({ error: 'operation', logoutPending: false })
      throw error
    }
  }

  const openOffice = async (action?: UouoOfficeAction): Promise<string | undefined> => {
    publish({ error: null })
    try {
      if (bridge !== undefined && action !== 'spotlight-embed') {
        await bridge.openOffice(action)
        return undefined
      }
      if (hostNavigationBridge !== undefined && action !== 'spotlight-embed') {
        await hostNavigationBridge.openOffice(action)
        return undefined
      }
      const result = await ctx.remote.uouoworkAccount.getServiceOrigin()
      if (!result.ok) throw new Error('Uouo Work service origin was unavailable')
      return buildPlatformPageUrl(result.value, 'messages', state.getSnapshot().snapshot?.activeTenantId ?? '', action)
    } catch (error) {
      publish({ error: 'operation' })
      throw error
    }
  }

  const openPlatformPage = async (page: UouoWorkPage): Promise<string | undefined> => {
    if (bridge !== undefined) {
      await bridge.openPage(page)
      return undefined
    }
    const result = await ctx.remote.uouoworkAccount.getServiceOrigin()
    if (!result.ok) throw new Error('Uouo Work service origin was unavailable')
    return buildPlatformPageUrl(result.value, page, state.getSnapshot().snapshot?.activeTenantId ?? '')
  }

  const refreshPreferences = async (): Promise<void> => {
    const account = state.getSnapshot().snapshot
    if (account?.status !== 'signed-in' || account.user === null) {
      publishPreferenceNotice(null)
      return
    }
    const userId = account.user.id
    const epoch = preferenceEpoch
    const revision = preferenceRevision
    try {
      const result = await ctx.remote.uouoworkAccount.getPreferences(userId)
      if (!result.ok) throw new Error('Uouo Work preferences could not be read')
      if (!isCurrentPreferenceRequest(userId, epoch, revision, state.getSnapshot(), preferenceEpoch, preferenceRevision)) return
      const localeId = result.value.displayLanguage === 'zh-CN' ? 'zh'
        : result.value.displayLanguage === 'en-US' ? 'en' : undefined
      const localeAvailable = localeId === undefined || ctx.locale.getLocale().locales.some(locale => locale.id === localeId)
      const canApplyLocale = !pendingPreferences.displayLanguage && !failedPreferences.displayLanguage
        && !localOnlyPreferences.displayLanguage
      if (localeId !== undefined && localeAvailable && canApplyLocale) {
        ctx.locale.setLocale(localeId)
      }
      const theme = result.value.themeMode
      const themeAvailable = theme === undefined || theme === 'system'
        || ctx.theme.getTheme().themes.some(option => option.id === theme)
      const canApplyTheme = !pendingPreferences.themeMode && !failedPreferences.themeMode && !localOnlyPreferences.themeMode
      if (theme !== undefined && themeAvailable && canApplyTheme) {
        ctx.theme.setTheme(theme)
      }
      const hasUnsupportedValue = !localeAvailable || !themeAvailable
      publishPreferenceNotice(hasUnsupportedValue ? 'unsupported' : currentPreferenceNotice(failedPreferences, localOnlyPreferences))
    } catch {
      if (isCurrentPreferenceRequest(userId, epoch, revision, state.getSnapshot(), preferenceEpoch, preferenceRevision)) {
        publishPreferenceNotice('failed')
      }
    }
  }

  const savePreference = (field: keyof UouoAccountPreferences, value: UouoAccountPreferences | undefined): void => {
    preferenceRevision++
    const account = state.getSnapshot().snapshot
    if (account?.status !== 'signed-in' || account.user === null) {
      publishPreferenceNotice(null)
      return
    }
    if (value === undefined) {
      localOnlyPreferences = { ...localOnlyPreferences, [field]: true }
      publishPreferenceNotice(currentPreferenceNotice(failedPreferences, localOnlyPreferences))
      return
    }
    const userId = account.user.id
    const epoch = preferenceEpoch
    const fieldRevision = preferenceFieldRevision[field] + 1
    preferenceFieldRevision = { ...preferenceFieldRevision, [field]: fieldRevision }
    pendingPreferences = { ...pendingPreferences, [field]: true }
    failedPreferences = { ...failedPreferences, [field]: false }
    localOnlyPreferences = { ...localOnlyPreferences, [field]: false }
    publishPreferenceNotice(currentPreferenceNotice(failedPreferences, localOnlyPreferences))
    void ctx.remote.uouoworkAccount.setPreferences(userId, value).then((result) => {
      if (!result.ok) throw new Error('Uouo Work preferences could not be saved')
      if (preferenceEpoch !== epoch || preferenceFieldRevision[field] !== fieldRevision
        || !isCurrentPreferenceAccount(userId, state.getSnapshot(), preferenceEpoch, epoch)) return
      pendingPreferences = { ...pendingPreferences, [field]: false }
      failedPreferences = { ...failedPreferences, [field]: false }
      publishPreferenceNotice(currentPreferenceNotice(failedPreferences, localOnlyPreferences))
    }).catch(() => {
      if (preferenceEpoch !== epoch || preferenceFieldRevision[field] !== fieldRevision
        || !isCurrentPreferenceAccount(userId, state.getSnapshot(), preferenceEpoch, epoch)) return
      pendingPreferences = { ...pendingPreferences, [field]: false }
      failedPreferences = { ...failedPreferences, [field]: true }
      publishPreferenceNotice(currentPreferenceNotice(failedPreferences, localOnlyPreferences))
    })
  }

  const setLocale = (id: string): void => {
    ctx.locale.setLocale(id)
    savePreference('displayLanguage', id === 'zh' ? { displayLanguage: 'zh-CN' }
      : id === 'en' ? { displayLanguage: 'en-US' } : undefined)
  }

  const setTheme = (id: string): void => {
    ctx.theme.setTheme(id)
    savePreference('themeMode', id === 'system' || id === 'light' || id === 'dark' ? { themeMode: id } : undefined)
  }

  const saveAvatar = async (userId: UouoUserId, value: string | null): Promise<void> => {
    if (state.getSnapshot().snapshot?.user?.id !== userId) throw new Error('the signed-in account changed during profile photo processing')
    publish({ avatarError: null })
    try {
      const result = await ctx.remote.uouoworkAccount.setAvatar(userId, value)
      if (!result.ok) throw new Error('profile photo update was refused')
      if (state.getSnapshot().snapshot?.user?.id === userId) publish({ avatarSrc: result.value, avatarError: null })
    } catch (error) {
      try {
        const result = await ctx.remote.uouoworkAccount.getAvatar(userId)
        if (state.getSnapshot().snapshot?.user?.id === userId) {
          publish(result.ok ? { avatarSrc: result.value, avatarError: null } : { avatarSrc: null, avatarError: 'load' })
        }
      } catch {
        if (state.getSnapshot().snapshot?.user?.id === userId) publish({ avatarSrc: null, avatarError: 'load' })
      }
      throw error
    }
  }

  const accountState: ObservableSnapshot<UouoAccountUiState> = state
  const injected: AccountMenuInjected = {
    hooks: { account: accountState, locale: ctx.locale, preferences },
    isDesktop: bridge !== undefined,
    requestLogin,
    cancelLogin,
    reopenAuthorization,
    switchTenant,
    logout,
    openOffice,
    openPlatformPage,
    refreshPreferences,
    saveAvatar,
    retryTenants: async () => { await retryTenantLoad?.() },
    setLocale,
    setTheme,
  }
  const headerInjected: WorkspaceHeaderControlsInjected = {
    hooks: { account: accountState },
    isDesktop: bridge !== undefined,
    switchTenant,
    openOffice,
    openPlatformPage,
    retryTenants: async () => { await retryTenantLoad?.() },
  }
  const hostConnectionsInjected: HostConnectionsControlInjected = {
    hooks: { account: accountState },
    canOpenLocalHost,
    getLocalAgentTarget: async () => bridge === undefined ? null : bridge.getLocalAgentTarget(),
    currentHostOrigin: currentHostOrigin(),
    listHostConnections: async (userId, tenantId) => {
      const result = await ctx.remote.uouoworkAccount.listHostConnections(userId, tenantId)
      if (!result.ok) throw result.error
      return result.value
    },
    selectHostConnection: async (userId, tenantId, hostId) => {
      const result = await ctx.remote.uouoworkAccount.selectHostConnection(userId, tenantId, hostId)
      if (!result.ok) throw result.error
      return result.value
    },
    renameHostConnection: async (userId, tenantId, hostId, name) => {
      const result = await ctx.remote.uouoworkAccount.renameHostConnection(userId, tenantId, hostId, name)
      if (!result.ok) throw result.error
      return result.value
    },
    createHostLinkChallenge: async (userId, tenantId, input) => {
      const result = await ctx.remote.uouoworkAccount.createHostLinkChallenge(userId, tenantId, input)
      if (!result.ok) throw result.error
      return result.value
    },
    completeHostLinkChallenge: async (userId, tenantId, token) => {
      const result = await ctx.remote.uouoworkAccount.completeHostLinkChallenge(userId, tenantId, token)
      if (!result.ok) throw result.error
      return result.value
    },
    requestHostLinkReauthentication,
    cancelHostLinkReauthentication,
    unlinkHostConnection: async (userId, tenantId, hostId) => {
      const result = await ctx.remote.uouoworkAccount.unlinkHostConnection(userId, tenantId, hostId)
      if (!result.ok) throw result.error
    },
    openHostAuthentication,
    openHost: navigateToHost,
  }
  const loginGateInjected: UouoWebLoginGateInjected = {
    hooks: { account: accountState },
    isDesktop: bridge !== undefined,
    autoRecover: isWebAgentClientSession(),
    requestLogin,
    cancelLogin,
  }

  ctx.remoteAccess.whenAccess('uouoworkAccount/watch', function* () {
    const stream = ctx.remote.$stream<UouoAccountUpdate>({
      name: 'uouoworkAccount',
      open: signal => ctx.remote.uouoworkAccount.watch(signal),
      ended: () => new Error('Uouo Work account stream ended'),
      carrierFailed: () => { publish({ loading: false, error: 'connection' }) },
    })
    let ended: boolean = false
    let tenantLoad: Promise<void> | undefined
    let generation = 0
    let tenantLoadAccountId: string | null | undefined
    let avatarAccountId: string | null = null
    let publishedScope: string | undefined
    const isEnded = (): boolean => ended
    yield () => {
      ended = true
      generation++
      tenantLoad = undefined
      retryTenantLoad = undefined
      state.set({
        snapshot: null, loading: false, logoutPending: false, error: null, loginRequest: null,
        avatarSrc: null, avatarError: null,
      })
      return stream.dispose()
    }
    const loadTenants = (epoch: number, baseSnapshot: UouoAccountSnapshot): Promise<void> => {
      const accountId = baseSnapshot.user?.id ?? null
      if (ended) return Promise.resolve()
      if (tenantLoad !== undefined) return tenantLoad
      if (tenantLoadAccountId === accountId) return Promise.resolve()
      tenantLoadAccountId = accountId
      const request = (async () => {
        const result = await ctx.remote.uouoworkAccount.listTenants()
        if (isEnded() || epoch !== generation) return
        if (!result.ok) throw new Error('tenant list was refused')
        publish({ snapshot: { ...baseSnapshot, tenants: result.value }, error: null })
      })().catch(() => {
        if (!ended && epoch === generation) publish({ error: 'tenant' })
      }).finally(() => { if (tenantLoad === request) tenantLoad = undefined })
      tenantLoad = request
      return request
    }
    retryTenantLoad = async () => {
      const current = state.getSnapshot().snapshot
      if (current?.status !== 'signed-in') return
      tenantLoadAccountId = undefined
      await loadTenants(generation, current)
    }
    void (async () => {
      for await (const frame of stream) {
        if (isEnded()) return
        const previous = state.getSnapshot().snapshot
        const snapshot = frame.value.state
        const accountChanged = previous?.status !== snapshot.status
          || previous.user?.id !== snapshot.user?.id
        if (accountChanged) {
          generation++
          preferenceEpoch++
          preferenceRevision++
          preferenceFieldRevision = {
            displayLanguage: preferenceFieldRevision.displayLanguage + 1,
            themeMode: preferenceFieldRevision.themeMode + 1,
          }
          pendingPreferences = { displayLanguage: false, themeMode: false }
          failedPreferences = { displayLanguage: false, themeMode: false }
          localOnlyPreferences = { displayLanguage: false, themeMode: false }
          publishPreferenceNotice(null)
          tenantLoadAccountId = undefined
        }
        const nextAvatarAccountId = snapshot.status === 'signed-in' ? snapshot.user?.id ?? null : null
        if (avatarAccountId !== nextAvatarAccountId) {
          avatarAccountId = nextAvatarAccountId
          publish({ avatarSrc: null, avatarError: null })
          if (nextAvatarAccountId !== null) {
            const avatarEpoch = generation
            void ctx.remote.uouoworkAccount.getAvatar(nextAvatarAccountId).then((result) => {
              if (ended || avatarEpoch !== generation || avatarAccountId !== nextAvatarAccountId) return
              if (result.ok) publish({ avatarSrc: result.value, avatarError: null })
              else {
                publish({ avatarError: 'load' })
                console.error(`[uouowork-account] profile avatar read failed (${result.error.code}): ${result.error.message}`)
              }
            }).catch(() => {
              if (!ended && avatarEpoch === generation) {
                publish({ avatarError: 'load' })
                console.error('[uouowork-account] profile avatar read failed; the Remote call rejected before returning a typed result')
              }
            })
          }
        }
        publish({
          snapshot,
          loading: false,
          error: null,
          loginRequest: snapshot.status === 'signed-in' ? null : state.getSnapshot().loginRequest,
        })
        const signedIn = snapshot.status === 'signed-in' && snapshot.user !== null
        const scope = signedIn ? `${snapshot.user.id}\u0000${snapshot.activeTenantId ?? ''}` : ''
        if (scope !== publishedScope) {
          const changed = publishedScope !== undefined
          publishedScope = scope
          if (signedIn) void initializeDefaultWorkspaceForScope(snapshot)
          if (changed) {
            ctx.emit('uouo-account/client-scope-changed', signedIn
              ? { userId: snapshot.user.id, tenantId: snapshot.activeTenantId }
              : { userId: '', tenantId: null })
          }
        }
        synchronizeSessionList(snapshot)
        frame.accept()
        if (accountChanged && snapshot.status === 'signed-in') void refreshPreferences()
        if (previous?.status !== 'signed-in' && snapshot.status === 'signed-in') {
          void initializeSignedInAccount()
        }
        if (snapshot.status === 'signed-in' && snapshot.tenants.length === 0) void loadTenants(generation, snapshot)
        if (snapshot.status === 'signed-out') {
          tenantLoad = undefined
          tenantLoadAccountId = undefined
        }
      }
    })().catch(() => {
      if (!ended) publish({ loading: false, error: 'connection' })
    })
  })

  ctx.remoteAccess.whenAccess('uouoworkAccount/watch', () => ctx.slots.inject('shell.topbar.account', () => ctx.slots.register({
    name: 'shell.topbar.account', locale: NS, inject: () => injected,
  }, AccountMenu)))
  ctx.remoteAccess.whenAccess('uouoworkAccount/watch', () => ctx.slots.inject('shell.topbar.leading', () => ctx.slots.register({
    name: 'shell.topbar.leading', locale: NS, inject: () => headerInjected,
  }, WorkspaceHeaderControls)))
  ctx.remoteAccess.whenAccess('uouoworkAccount/watch', () => ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
    name: 'sidebar.footer.action', id: 'uouowork-host-connections', order: 100,
    locale: NS, inject: () => hostConnectionsInjected,
  }, HostConnectionsControl)))
  ctx.remoteAccess.whenAccess('uouoworkAccount/watch', () => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'uouowork-login-gate', locale: NS, inject: () => loginGateInjected,
  }, UouoWebLoginGate)))

  if (process.env.DSH_CLIENT_BUILD_PROFILE !== 'official') {
    ctx.slots.inject('sidebar.brand.mark', () => ctx.slots.register({
      name: 'sidebar.brand.mark', locale: NS,
    }, UouoSidebarBrandMark))
    ctx.slots.inject('sidebar.brand.name', () => ctx.slots.register({
      name: 'sidebar.brand.name', locale: NS,
    }, UouoBrandName))
    ctx.slots.inject('conversation.hero.brand.mark', () => ctx.slots.register({
      name: 'conversation.hero.brand.mark', locale: NS,
    }, UouoBrandMark))
    ctx.slots.inject('conversation.hero.brand.title', () => ctx.slots.register({
      name: 'conversation.hero.brand.title', locale: NS,
    }, UouoHeroTitle))
  }
}

/** Keep the account menu subscribed only to the active theme and its picker options. */
function themePreferences(snapshot: ThemeSnapshot, syncNotice: AccountMenuPreferences['syncNotice'] = null): AccountMenuPreferences {
  return {
    theme: snapshot.preference,
    themes: snapshot.themes.map(({ id, colorScheme }) => ({ id, colorScheme })),
    syncNotice,
  }
}

/** Build a same-origin Uouo Work link from a closed set of menu destinations. */
function buildPlatformPageUrl(origin: string, page: UouoWorkPage, tenantId: string, action?: UouoOfficeAction): string {
  const path = action === 'spotlight-embed' ? '/spotlight.html'
    : page === 'settings' || page === 'profile' ? '/settings/profile'
      : page === 'admin' ? '/organization-admin/overview' : '/messages'
  const url = new URL(path, origin)
  url.searchParams.set('dsh_client', '1')
  url.searchParams.set('dsh_surface', 'web')
  if (tenantId !== '') url.searchParams.set('tenant_id', tenantId)
  if (action !== undefined && action !== 'spotlight-embed') url.searchParams.set('topbar_action', action)
  return url.href
}

/** Discard stale preference reads and writes after a user choice or account switch. */
function isCurrentPreferenceRequest(
  userId: UouoUserId,
  epoch: number,
  revision: number,
  current: UouoAccountUiState,
  currentEpoch: number,
  currentRevision: number,
): boolean {
  return revision === currentRevision && isCurrentPreferenceAccount(userId, current, currentEpoch, epoch)
}

/** Keep the strongest preference sync message visible for all changed fields. */
function currentPreferenceNotice(
  failed: Readonly<{ displayLanguage: boolean; themeMode: boolean }>,
  localOnly: Readonly<{ displayLanguage: boolean; themeMode: boolean }>,
): AccountMenuPreferences['syncNotice'] {
  if (failed.displayLanguage || failed.themeMode) return 'failed'
  if (localOnly.displayLanguage || localOnly.themeMode) return 'unsupported'
  return null
}

/** Ignore preference writes after sign-out or an account switch. */
function isCurrentPreferenceAccount(
  userId: UouoUserId,
  current: UouoAccountUiState,
  currentEpoch: number,
  expectedEpoch: number,
): boolean {
  return expectedEpoch === currentEpoch
    && current.snapshot?.status === 'signed-in' && current.snapshot.user?.id === userId
}
