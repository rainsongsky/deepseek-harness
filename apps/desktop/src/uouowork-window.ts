/** Isolated Uouo Work Office view and OAuth window owned by the Desktop shell. */

import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { app, BrowserWindow, WebContentsView, session, shell, type WebContents } from 'electron'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { UouoOfficeSessionHandoff, UouoWorkPage } from '@deepseek-ai/dsh-uouowork-account/types'
import type { DesktopUouoOfficeAction } from './ipc.ts'

/** Uouo browser state persists between Office and account authorization windows. */
export const UOUOWORK_PARTITION = 'persist:dsh-uouowork'

/** Shared fallback page from uouo.work.chat/apps/desktop/service-unavailable.html. */
export const UOUO_UNAVAILABLE_PAGE = 'service-unavailable.html'
/** In-page signal emitted by the fallback page's "Back" button. */
export const UOUO_UNAVAILABLE_RETURN_HASH = '#uouo-unavailable-return-agent'
/** In-page signal emitted by the fallback page's "Try again" button. */
export const UOUO_UNAVAILABLE_RETRY_HASH = '#uouo-unavailable-retry'

/** Resolve the single shared service-unavailable page from the bundled or sibling Uouo Work desktop app. */
export function resolveUnavailablePagePath(): string {
  const bundled = join(app.getAppPath(), 'renderer', UOUO_UNAVAILABLE_PAGE)
  if (existsSync(bundled)) return bundled
  return resolve(app.getAppPath(), '../../../uouo.work.chat/apps/desktop', UOUO_UNAVAILABLE_PAGE)
}

/** A native Uouo Work sign-in page failed to load; the waiting attempt remains available. */
export class UouoAuthorizationPageLoadError extends HarnessError {
  /** @param cause - Electron navigation failure without exposing the authorize URL in the message. */
  constructor(cause: unknown) {
    super(
      'The Uouo Work authorization page could not be loaded.',
      'DESKTOP_UOUOWORK_AUTHORIZATION_LOAD_FAILED',
      { cause },
    )
  }
}

/** Validate the one-time challenge handoff used to authenticate and register a candidate Host. */
export function validateHostLinkAuthenticationUrl(value: string, tenantId: string): string {
  let url: URL
  try { url = new URL(value) }
  catch (cause) {
    throw new HarnessError('The candidate Host authentication URL is invalid.', 'DESKTOP_HOST_AUTH_URL_INVALID', { cause })
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname.toLowerCase())
  const queryKeys = [...url.searchParams.keys()]
  const handoff = new URLSearchParams(url.hash.slice(1))
  const handoffKeys = [...handoff.keys()]
  const tenantIds = url.searchParams.getAll('tenant_id')
  const validHandoff = handoffKeys.length === 1 && handoff.getAll('dsh_host_link').length === 1
    && /^[A-Za-z0-9_-]{43}$/u.test(handoff.get('dsh_host_link') ?? '')
  const validQuery = queryKeys.length === 3
    && ['dsh_client', 'dsh_surface', 'tenant_id'].every(key => url.searchParams.getAll(key).length === 1)
    && url.searchParams.get('dsh_client') === '1' && url.searchParams.get('dsh_surface') === 'web'
    && tenantIds.length === 1 && tenantIds[0] === tenantId
  if (!(url.protocol === 'https:' || (url.protocol === 'http:' && loopback))
    || url.pathname !== '/' || url.username !== '' || url.password !== '' || !validQuery || !validHandoff) {
    throw new HarnessError('The candidate Host authentication URL is not allowed.', 'DESKTOP_HOST_AUTH_URL_INVALID')
  }
  return url.href
}

/** A mode action received from the Uouo Work application. */
export type UouoModeAction =
  | { readonly mode: 'agent'; readonly tenantId?: string }
  | { readonly mode: 'tenant'; readonly tenantId: string }
  | { readonly mode: 'logout' }

/** Validate a link before the shell executes a Uouo mode action. */
export function parseUouoModeLink(value: string): UouoModeAction | undefined {
  let url: URL
  try { url = new URL(value) }
  catch { return undefined }
  if (url.protocol !== 'dsh:' || url.hostname !== 'open' || !['', '/'].includes(url.pathname)
    || url.username !== '' || url.password !== '' || url.hash !== '') return undefined
  const mode = url.searchParams.get('mode')
  const keys = [...url.searchParams.keys()]
  const tenantIds = url.searchParams.getAll('tenant_id')
  if (mode === 'agent' && url.searchParams.getAll('mode').length === 1
    && keys.every(key => key === 'mode' || key === 'tenant_id')) {
    if (tenantIds.length === 0) return { mode }
    const tenantId = tenantIds[0]
    if (tenantIds.length === 1 && tenantId !== undefined && /^[A-Za-z0-9_-]{1,128}$/.test(tenantId)) {
      return { mode, tenantId }
    }
  }
  if (mode === 'logout' && [...url.searchParams.keys()].length === 1) return { mode }
  if (mode === 'tenant' && [...url.searchParams.keys()].length === 2
    && [...url.searchParams.keys()].every(key => key === 'mode' || key === 'tenant_id')) {
    const tenantId = url.searchParams.get('tenant_id')
    if (tenantId !== null && /^[A-Za-z0-9_-]{1,128}$/.test(tenantId)) return { mode, tenantId }
  }
  return undefined
}

/** Uouo origins accepted by the native browser surface. */
export function validateUouoOrigin(value: string): string {
  let url: URL
  try { url = new URL(value) }
  catch (cause) { throw new Error('Uouo Work service origin is invalid', { cause }) }
  const loopback = isLoopbackHost(url.hostname)
  if (url.username !== '' || url.password !== '' || url.pathname !== '/' || url.search !== '' || url.hash !== ''
    || !(url.protocol === 'https:' || (loopback && url.protocol === 'http:'))) {
    throw new Error('Uouo Work service origin must use HTTPS')
  }
  return url.origin
}

/** Build a Uouo Work login URL that resumes one Host authorization request.
 * @param authorizeUrl - Host-created PKCE authorization URL.
 * @param origin - validated Uouo Work service origin.
 * @returns canonical Uouo Work login URL with the Host authorization URL as its return target.
 */
export function createUouoLoginUrl(authorizeUrl: string, origin: string): string {
  const trustedOrigin = validateUouoOrigin(origin)
  const authorize = new URL(authorizeUrl)
  if (authorize.origin !== trustedOrigin || authorize.username !== '' || authorize.password !== ''
    || authorize.pathname !== '/harness/authorize' || authorize.hash !== ''
    || authorize.searchParams.getAll('state').length !== 1 || (authorize.searchParams.get('state')?.length ?? 0) < 32) {
    throw new Error('Uouo Work authorization URL is invalid')
  }
  authorize.searchParams.set('dsh_client', '1')
  const login = new URL('/login', uouoLoginPageOrigin(trustedOrigin))
  login.searchParams.set('dsh_client', '1')
  login.searchParams.set('return_to', authorize.href)
  return login.href
}

/** Resolve the development account page separately from the public authorization origin. */
function uouoLoginPageOrigin(serviceOrigin: string): string {
  if (serviceOrigin === 'https://dev.uouo.work') return 'https://dev.uouo.work:5174'
  return serviceOrigin
}

/** Check a browser-reported URL against the configured Uouo Work origin.
 * @param value - URL reported by Electron for the frame or link referrer.
 * @param origin - validated Uouo Work origin.
 * @returns whether the URL belongs to that origin.
 */
function isSameUouoOrigin(value: string, origin: string): boolean {
  return URL.canParse(value) && new URL(value).origin === origin
}

type DesktopOwner = Pick<BrowserWindow,
  'contentView' | 'getContentBounds' | 'on' | 'removeListener' | 'show' | 'focus' | 'isDestroyed'>

/** Owns the Office view, authorization window, and Uouo Work storage; no token crosses into Electron. */
export class DesktopUouoWorkWindows {
  private office: WebContentsView | undefined
  private authorization: BrowserWindow | undefined
  private origin: string | undefined
  private officeUrl: string | undefined
  private owner: DesktopOwner | undefined
  private releaseOfficeOwner: (() => void) | undefined
  private showingUnavailable = false
  private disposed = false

  /*   * @param onModeAction - callback for a validated Uouo-to-Harness mode link.
   * @param blocked - whether an owner cannot open a product view under a shell overlay.
   * @param onRetryOffice - callback to reopen Office with a fresh one-use handoff after a load failure.
   */
  constructor(private readonly onModeAction: (action: UouoModeAction) => void,
    private readonly blocked: (owner: DesktopOwner) => boolean = () => false,
    private readonly onRetryOffice?: () => void) {}

  /** Open a fixed Uouo Work page as an isolated view in the current Desktop window.
   * @param owner - Harness window that remains open underneath the Office view.
   * @param origin - validated service origin supplied by the Host account service.
   * @param tenantId - active tenant passed to the Uouo Work bootstrap, when signed in.
   * @param page - allowlisted account menu destination.
   * @param handoff - one-use sign-in grant created by the Host account service.
   */
  async openOffice(owner: BrowserWindow, origin: string, tenantId: string | null | undefined,
    handoff: UouoOfficeSessionHandoff, page: UouoWorkPage = 'messages', action?: DesktopUouoOfficeAction): Promise<void> {
    const trustedOrigin = validateUouoOrigin(origin)
    const officeUrl = createOfficeUrl(trustedOrigin, tenantId, page, action, handoff)
    await this.openTrustedPage(owner, trustedOrigin, officeUrl.href)
  }

  /** Show the Uouo Work login page after Desktop sign-out.
   * @param owner - Harness window that remains open underneath the login page.
   * @param origin - validated service origin supplied by the Host account service.
   * @param email - previous account email used to prefill the login form.
   * @throws {Error} when the origin is invalid, a shell overlay blocks the view, or the login page cannot load.
   */
  async openLoginPage(owner: BrowserWindow, origin: string, email?: string): Promise<void> {
    const trustedOrigin = validateUouoOrigin(origin)
    const loginUrl = new URL('/login', uouoLoginPageOrigin(trustedOrigin))
    loginUrl.searchParams.set('dsh_client', '1')
    const previousEmail = email?.trim()
    if (previousEmail !== undefined && previousEmail !== '' && previousEmail.length <= 320) {
      loginUrl.searchParams.set('email', previousEmail)
    }
    await this.openTrustedPage(owner, trustedOrigin, loginUrl.href, loginUrl.origin)
  }

  private async openTrustedPage(owner: BrowserWindow, trustedOrigin: string, destination: string,
    loginOrigin?: string): Promise<void> {
    if (this.disposed) throw new Error('Uouo Work window manager is disposed')
    if (this.blocked(owner)) throw new Error('Uouo Work view is blocked by a shell overlay')
    if (this.office !== undefined && !this.office.webContents.isDestroyed()
      && owner === this.owner && trustedOrigin === this.origin) {
      if (destination !== this.officeUrl) {
        this.officeUrl = destination
        await this.office.webContents.loadURL(destination)
      }
      this.focusOffice()
      return
    }
    this.closeOffice(false)
    this.origin = trustedOrigin
    this.officeUrl = destination
    this.owner = owner
    const browserSession = session.fromPartition(UOUOWORK_PARTITION)
    browserSession.setPermissionRequestHandler((_contents, _permission, callback) => { callback(false) })
    browserSession.setPermissionCheckHandler(() => false)
    const view = new WebContentsView({ webPreferences: {
      session: browserSession, sandbox: true, contextIsolation: true,
      nodeIntegration: false, webSecurity: true, spellcheck: true,
    } })
    this.office = view
    view.webContents.setWindowOpenHandler(({ url, referrer }) => {
      const modeAction = parseUouoModeLink(url)
      if (modeAction !== undefined) {
        if (isSameUouoOrigin(referrer.url, trustedOrigin)
          && isSameUouoOrigin(view.webContents.getURL(), trustedOrigin)) this.onModeAction(modeAction)
        return { action: 'deny' }
      }
      try {
        const destination = new URL(url)
        if (destination.protocol === 'https:' && destination.username === '' && destination.password === '') {
          void shell.openExternal(destination.href).catch(() => undefined)
        }
      } catch { /* Invalid destinations are discarded. */ }
      return { action: 'deny' }
    })
    view.webContents.on('will-attach-webview', (event) => { event.preventDefault() })
    this.bindNavigation(view.webContents, trustedOrigin, undefined, undefined, loginOrigin)
    const updateBounds = (): void => {
      if (this.office !== view || owner.isDestroyed()) return
      const { width, height } = owner.getContentBounds()
      view.setBounds({ x: 0, y: 0, width, height })
    }
    const closeWithOwner = (): void => { if (this.office === view) this.closeOffice(false) }
    owner.on('resize', updateBounds)
    owner.on('closed', closeWithOwner)
    this.releaseOfficeOwner = () => {
      owner.removeListener('resize', updateBounds)
      owner.removeListener('closed', closeWithOwner)
    }
    view.setVisible(false)
    owner.contentView.addChildView(view)
    updateBounds()
    try { await view.webContents.loadURL(destination) }
    catch (error) {
      if (this.office !== view) return
      const aborted = error instanceof Error && 'code' in error && error.code === 'ERR_ABORTED'
      if (!aborted) await this.showServiceUnavailable(view.webContents, destination, describeLoadError(error))
    }
    if (this.office === view && !view.webContents.isDestroyed() && !owner.isDestroyed()) {
      view.setVisible(true)
      owner.show()
      owner.focus()
      view.webContents.focus()
    }
  }

  /** @returns whether the embedded Office view is currently alive. */
  isOfficeOpen(): boolean { return this.office !== undefined && !this.office.webContents.isDestroyed() }

  /** Bring the Office view to the foreground in its owning Desktop window. */
  focusOffice(): boolean {
    const view = this.office
    const owner = this.owner
    if (view === undefined || view.webContents.isDestroyed() || owner === undefined || owner.isDestroyed()) return false
    owner.show()
    owner.focus()
    view.webContents.focus()
    return true
  }

  /**
   * Open the canonical Uouo Work login page with the Host-created OAuth URL as its return target.
   * A login redirect reaches the PKCE authorization URL in the same isolated partition; an existing Uouo Work
   * session continues to authorization when the login route redirects to the workbench.
   * @param authorizeUrl - Host-created OAuth URL validated against `origin`.
   * @param redirectUri - exact callback accepted for this attempt.
   * @param origin - trusted Uouo Work origin.
   * @param callbackOrigin - exact Desktop Host origin that receives the callback.
   * @param onUserClose - called when the user closes the active authorization window.
   * @param onAuthorizationLoadError - called when returning from login cannot load the PKCE URL.
   */
  async openAuthorization(authorizeUrl: string, redirectUri: string, origin: string, callbackOrigin: string,
    onUserClose?: () => void, onAuthorizationLoadError?: (error: unknown) => void): Promise<void> {
    if (this.disposed) throw new Error('Uouo Work window manager is disposed')
    const trustedOrigin = validateUouoOrigin(origin)
    const trustedCallbackOrigin = validateUouoOrigin(callbackOrigin)
    const authorize = new URL(authorizeUrl)
    const callback = new URL(redirectUri)
    const expectedState = authorize.searchParams.get('state')
    if (authorize.origin !== trustedOrigin || authorize.username !== '' || authorize.password !== ''
      || authorize.pathname !== '/harness/authorize' || authorize.hash !== ''
      || authorize.searchParams.getAll('state').length !== 1
      || callback.origin !== trustedCallbackOrigin || callback.pathname !== '/uouo/oauth/callback'
      || callback.search !== '' || callback.hash !== '' || expectedState === null || expectedState.length < 32) {
      throw new Error('Uouo Work authorization URL is invalid')
    }
    authorize.searchParams.set('dsh_client', '1')
    this.closeAuthorization()
    const window = this.createWindow('uouo.work sign in')
    this.authorization = window
    const loginUrl = createUouoLoginUrl(authorize.href, trustedOrigin)
    const loginOrigin = new URL(loginUrl).origin
    this.bindNavigation(window.webContents, trustedOrigin, callback.href, expectedState, loginOrigin)
    let loginPending = true
    const continueAuthorization = (_event: Electron.Event, value: string): void => {
      if (!loginPending || window.isDestroyed()) return
      let destination: URL
      try { destination = new URL(value) }
      catch { return }
      if (![trustedOrigin, loginOrigin].includes(destination.origin)
        || (destination.origin === loginOrigin && destination.pathname === '/login')) return
      loginPending = false
      if (destination.href === authorize.href) return
      void window.loadURL(authorize.href).catch((error: unknown) => {
        if (this.authorization !== window) return
        this.closeAuthorization()
        onAuthorizationLoadError?.(error)
      })
    }
    window.webContents.on('did-navigate', continueAuthorization)
    window.webContents.on('did-navigate-in-page', continueAuthorization)
    window.once('closed', () => {
      if (this.authorization !== window) return
      this.authorization = undefined
      onUserClose?.()
    })
    const navigation = window.loadURL(loginUrl)
    window.show()
    window.focus()
    try { await navigation }
    catch (error) {
      const aborted = error instanceof Error && 'code' in error && error.code === 'ERR_ABORTED'
      if (!aborted) throw new UouoAuthorizationPageLoadError(error)
    }
    if (!window.isDestroyed()) { window.show(); window.focus() }
  }

  /** Open the canonical Uouo Work login page in the system browser for a Desktop OAuth attempt.
   * @param authorizeUrl - Host-created OAuth URL validated against `origin`.
   * @param redirectUri - exact callback accepted for this attempt.
   * @param origin - trusted Uouo Work origin.
   * @param callbackOrigin - exact Desktop Host origin that receives the callback.
   */
  async openAuthorizationInSystemBrowser(authorizeUrl: string, redirectUri: string, origin: string,
    callbackOrigin: string): Promise<void> {
    if (this.disposed) throw new Error('Uouo Work window manager is disposed')
    const trustedOrigin = validateUouoOrigin(origin)
    const trustedCallbackOrigin = validateUouoOrigin(callbackOrigin)
    const authorize = new URL(authorizeUrl)
    const callback = new URL(redirectUri)
    const expectedState = authorize.searchParams.get('state')
    if (authorize.origin !== trustedOrigin || authorize.username !== '' || authorize.password !== ''
      || authorize.pathname !== '/harness/authorize' || authorize.hash !== ''
      || authorize.searchParams.getAll('state').length !== 1
      || callback.origin !== trustedCallbackOrigin || callback.pathname !== '/uouo/oauth/callback'
      || callback.search !== '' || callback.hash !== '' || expectedState === null || expectedState.length < 32) {
      throw new Error('Uouo Work authorization URL is invalid')
    }
    await shell.openExternal(createUouoLoginUrl(authorize.href, trustedOrigin))
  }

  /** Focus the active authorization window when one exists.
   * @returns whether the active authorization window was focused.
   */
  focusAuthorization(): boolean {
    const window = this.authorization
    if (window === undefined || window.isDestroyed()) return false
    window.show()
    window.focus()
    return true
  }

  /** Show a friendly local page instead of a blank Office view when Uouo Work is unreachable. */
  private async showServiceUnavailable(contents: WebContents, destination: string, reason: string): Promise<void> {
    if (this.office?.webContents !== contents || contents.isDestroyed() || this.showingUnavailable) return
    if (contents.getURL().includes(UOUO_UNAVAILABLE_PAGE)) return
    this.showingUnavailable = true
    try {
      await contents.loadFile(resolveUnavailablePagePath())
      // The shared Uouo Work fallback page reads its state and actions from window.uouoDesktop.
      const state = {
        mode: 'office',
        targetUrl: safeDisplayUrl(destination),
        error: reason,
        locale: Intl.DateTimeFormat().resolvedOptions().locale,
      }
      await contents.executeJavaScript(`(() => {
        window.uouoDesktop = {
          getServiceUnavailableState: async () => ${JSON.stringify(state)},
          retryServiceUnavailable: () => { window.location.hash = '${UOUO_UNAVAILABLE_RETRY_HASH.slice(1)}' },
          returnFromServiceUnavailable: () => { window.location.hash = '${UOUO_UNAVAILABLE_RETURN_HASH.slice(1)}' },
        }
        if (typeof init === 'function') void init()
      })()`)
    } catch (error) {
      console.warn('desktop Uouo Work unavailable page failed to load', error)
      if (this.office?.webContents === contents) this.closeOffice(true)
    }
  }

  /** Close the Office view and optionally focus its owning Harness window. */
  closeOffice(returnToAgent: boolean): void {
    this.showingUnavailable = false
    const view = this.office
    this.office = undefined
    this.officeUrl = undefined
    this.releaseOfficeOwner?.()
    this.releaseOfficeOwner = undefined
    const owner = this.owner
    this.owner = undefined
    if (view !== undefined) {
      if (owner !== undefined && !owner.isDestroyed()) owner.contentView.removeChildView(view)
      if (!view.webContents.isDestroyed()) view.webContents.close({ waitForBeforeUnload: false })
    }
    if (returnToAgent && owner !== undefined && !owner.isDestroyed()) {
      owner.show()
      owner.focus()
    }
  }

  /** Close the OAuth window without changing Office mode. */
  closeAuthorization(): void {
    const window = this.authorization
    this.authorization = undefined
    if (window !== undefined && !window.isDestroyed()) window.close()
  }

  /** Copy the signed-in Uouo Work browser cookies into the main window session for cloud Host SSO. */
  async syncAccountSession(origin: string): Promise<void> {
    const trustedOrigin = validateUouoOrigin(origin)
    const source = session.fromPartition(UOUOWORK_PARTITION)
    const destination = session.defaultSession
    const cookies = await source.cookies.get({ url: trustedOrigin })
    for (const cookie of cookies) {
      const sameSite = cookie.sameSite === 'unspecified' ? undefined : cookie.sameSite
      await destination.cookies.set({
        url: trustedOrigin,
        name: cookie.name,
        value: cookie.value,
        ...(cookie.path === undefined ? {} : { path: cookie.path }),
        ...(cookie.secure === undefined ? {} : { secure: cookie.secure }),
        ...(cookie.httpOnly === undefined ? {} : { httpOnly: cookie.httpOnly }),
        ...(sameSite === undefined ? {} : { sameSite }),
        ...(cookie.expirationDate === undefined ? {} : { expirationDate: cookie.expirationDate }),
      })
    }
    destination.flushStorageData?.()
  }

  /** Clear default-session credentials and storage for origins reached through linked Hosts. */
  async clearDefaultSessionOrigins(origins: readonly string[]): Promise<void> {
    const browserSession = session.defaultSession
    const unique = new Set(origins.map(origin => validateUouoOrigin(origin)))
    for (const origin of unique) {
      await browserSession.clearStorageData({ origin,
        storages: ['cookies', 'localstorage', 'indexdb', 'serviceworkers', 'cachestorage'] })
    }
    if (unique.size > 0) browserSession.flushStorageData?.()
  }

  /** Clear all Uouo browser credentials and origin storage during unified sign-out. */
  async clearAccountStorage(origin: string): Promise<void> {
    const trustedOrigin = validateUouoOrigin(origin)
    this.closeAuthorization()
    this.closeOffice(false)
    const browserSession = session.fromPartition(UOUOWORK_PARTITION)
    await browserSession.clearStorageData({ origin: trustedOrigin,
      storages: ['cookies', 'localstorage', 'indexdb', 'serviceworkers', 'cachestorage'] })
    await browserSession.clearCache()
    browserSession.flushStorageData()
  }

  /** Attempt to sign out the Uouo Work browser session without blocking local sign-out. */
  async logoutBrowserSession(origin: string): Promise<void> {
    const trustedOrigin = validateUouoOrigin(origin)
    try {
      const response = await session.fromPartition(UOUOWORK_PARTITION).fetch(
        new URL('/api/v1/auth/logout', trustedOrigin).href,
        { method: 'POST', mode: 'no-cors', credentials: 'include', cache: 'no-store',
          signal: AbortSignal.timeout(10_000) },
      )
      if (response.type !== 'opaque' && !response.ok && response.status !== 401) {
        throw new Error(`Uouo Work browser logout was refused (${response.status})`)
      }
    } catch (error) {
      console.warn('desktop Uouo Work browser logout could not be confirmed',
        error instanceof Error ? error.name : 'non-error rejection')
    }
  }

  /** Dispose owned windows and their persistent session handlers during Desktop shutdown. */
  dispose(): void {
    this.disposed = true
    this.closeAuthorization()
    this.closeOffice(false)
    this.owner = undefined
  }

  private createWindow(title: string): BrowserWindow {
    const browserSession = session.fromPartition(UOUOWORK_PARTITION)
    browserSession.setPermissionRequestHandler((_webContents, _permission, callback) => { callback(false) })
    browserSession.setPermissionCheckHandler(() => false)
    const window = new BrowserWindow({ width: 1280, height: 820, minWidth: 800, minHeight: 600,
      show: false, title, webPreferences: { session: browserSession, sandbox: true, contextIsolation: true,
        nodeIntegration: false, webSecurity: true, spellcheck: true } })
    window.webContents.setWindowOpenHandler(({ url }) => {
      try {
        const destination = new URL(url)
        if (destination.protocol === 'https:' && destination.username === '' && destination.password === '') {
          void shell.openExternal(destination.href).catch(() => undefined)
        }
      } catch { /* Invalid destinations are discarded. */ }
      return { action: 'deny' }
    })
    window.webContents.on('will-attach-webview', (event) => { event.preventDefault() })
    return window
  }

  private bindNavigation(contents: WebContents, trustedOrigin: string, callbackUrl?: string, expectedState?: string,
    loginOrigin?: string): void {
    const allow = (value: string): boolean => {
      const action = parseUouoModeLink(value)
      if (action !== undefined) {
        this.onModeAction(action)
        return false
      }
      try {
        const destination = new URL(value)
        return (destination.origin === trustedOrigin || destination.origin === loginOrigin
          || (callbackUrl !== undefined && expectedState !== undefined
            && isValidCallback(destination, callbackUrl, expectedState)))
          && destination.username === '' && destination.password === ''
      } catch { return false }
    }
    contents.on('will-navigate', (event, url) => { if (!allow(url)) event.preventDefault() })
    contents.on('will-redirect', (event, url) => { if (!allow(url)) event.preventDefault() })
    contents.on('did-start-navigation', (_event, url, _isInPlace, isMainFrame) => {
      if (isMainFrame && this.office?.webContents === contents && !url.includes(UOUO_UNAVAILABLE_PAGE)) {
        this.showingUnavailable = false
      }
    })
    contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (!isMainFrame || this.office?.webContents !== contents) return
      if (url.endsWith(UOUO_UNAVAILABLE_RETURN_HASH)) this.closeOffice(true)
      else if (url.endsWith(UOUO_UNAVAILABLE_RETRY_HASH)) {
        this.closeOffice(false)
        this.onRetryOffice?.()
      }
    })
    contents.on('did-fail-load', (_event, code, description, _validatedURL, isMainFrame) => {
      if (!isMainFrame || code === -3 || this.office?.webContents !== contents) return
      void this.showServiceUnavailable(contents, this.officeUrl ?? '', `${description || 'load failed'} (${code})`)
    })
    contents.on('render-process-gone', () => {
      if (this.office?.webContents === contents) this.closeOffice(true)
      if (this.authorization?.webContents === contents) this.closeAuthorization()
    })
  }

}

const officePagePaths: Record<UouoWorkPage, string> = {
  messages: '/messages',
  settings: '/settings/profile',
  profile: '/settings/profile',
  admin: '/organization-admin/overview',
}

/** Build the trusted Office URL for one allowlisted menu page. */
function createOfficeUrl(origin: string, tenantId: string | null | undefined, page: UouoWorkPage,
  action: DesktopUouoOfficeAction | undefined, handoff: UouoOfficeSessionHandoff): URL {
  const url = new URL('/harness/office-session', origin)
  url.searchParams.set('dsh_client', '1')
  if (tenantId !== undefined && tenantId !== null) url.searchParams.set('tenant_id', tenantId)
  url.searchParams.set('return_to', officePagePaths[page])
  if (action !== undefined) url.searchParams.set('topbar_action', action)
  url.hash = new URLSearchParams({ office_ticket: handoff.ticket, office_verifier: handoff.verifier }).toString()
  return url
}

/** Show only origin + pathname so one-use Office handoff tickets are never displayed. */
function safeDisplayUrl(value: string): string {
  try {
    const parsed = new URL(value)
    return `${parsed.origin}${parsed.pathname}`
  } catch {
    return ''
  }
}

function describeLoadError(error: unknown): string {
  if (error instanceof Error) {
    const code = 'code' in error && typeof error.code === 'string' ? `${error.code}: ` : ''
    return `${code}${error.message}`.slice(0, 300)
  }
  return String(error ?? '').slice(0, 300)
}

function isLoopbackHost(hostname: string): boolean {
  if (hostname === 'localhost' || hostname === '[::1]') return true
  const octets = hostname.split('.').map(Number)
  return octets.length === 4 && octets.every(octet => Number.isInteger(octet) && octet >= 0 && octet <= 255)
    && octets[0] === 127
}

function isValidCallback(destination: URL, callbackUrl: string, expectedState: string): boolean {
  const callback = new URL(callbackUrl)
  const names = [...destination.searchParams.keys()]
  const code = destination.searchParams.getAll('code')
  const state = destination.searchParams.getAll('state')
  const errors = destination.searchParams.getAll('error')
  const descriptions = destination.searchParams.getAll('error_description')
  const hasCode = code.length === 1 && code[0] !== undefined && code[0].length > 0 && code[0].length <= 4096
  const hasError = errors.length === 1 && errors[0] !== undefined && errors[0].length > 0 && errors[0].length <= 128
  return destination.origin === callback.origin && destination.pathname === callback.pathname
    && destination.username === '' && destination.password === '' && destination.hash === ''
    && state.length === 1 && state[0] === expectedState && hasCode !== hasError
    && descriptions.length <= 1 && (descriptions[0]?.length ?? 0) <= 1024
    && names.every(name => ['code', 'state', 'error', 'error_description'].includes(name))
    && names.length === 2 + (descriptions.length === 1 ? 1 : 0)
}
