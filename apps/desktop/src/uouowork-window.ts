/** Isolated Uouo Work Office and OAuth windows owned by the Desktop shell. */

import { BrowserWindow, session, shell, type WebContents } from 'electron'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { UouoWorkPage } from '@deepseek-ai/dsh-uouowork-account/types'

/** Uouo browser state persists between Office and account authorization windows. */
export const UOUOWORK_PARTITION = 'persist:dsh-uouowork'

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

/** A mode action received from the Uouo Work application. */
export type UouoModeAction =
  | { readonly mode: 'agent' }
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
  if (mode === 'agent' && [...url.searchParams.keys()].length === 1) return { mode }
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

type DesktopOwner = Pick<BrowserWindow,
  'hide' | 'show' | 'focus' | 'isDestroyed' | 'getBounds' | 'isMaximized' | 'isFullScreen'>

/** Owns the browser windows and storage used by Uouo Work; no token crosses into Electron. */
export class DesktopUouoWorkWindows {
  private office: BrowserWindow | undefined
  private authorization: BrowserWindow | undefined
  private origin: string | undefined
  private officeUrl: string | undefined
  private owner: DesktopOwner | undefined
  private closingForModeSwitch = false
  private disposed = false

  /** @param onModeAction - callback for a validated Uouo-to-Harness mode link. */
  constructor(private readonly onModeAction: (action: UouoModeAction) => void) {}

  /** Open a fixed Uouo Work page in its persistent isolated partition.
   * @param owner - Harness window restored when the Office window closes.
   * @param origin - validated service origin supplied by the Host account service.
   * @param tenantId - active tenant passed to the Uouo Work bootstrap, when signed in.
   * @param page - allowlisted account menu destination.
   */
  async openOffice(owner: BrowserWindow, origin: string, tenantId?: string | null, page: UouoWorkPage = 'messages'): Promise<void> {
    if (this.disposed) throw new Error('Uouo Work window manager is disposed')
    const trustedOrigin = validateUouoOrigin(origin)
    const officeUrl = createOfficeUrl(trustedOrigin, tenantId, page)
    if (this.office !== undefined && !this.office.isDestroyed() && trustedOrigin === this.origin) {
      if (officeUrl.href !== this.officeUrl) {
        this.officeUrl = officeUrl.href
        await this.office.loadURL(officeUrl.href)
      }
      this.office.show()
      this.office.focus()
      owner.hide()
      return
    }
    this.closeOffice(false)
    this.origin = trustedOrigin
    this.officeUrl = officeUrl.href
    this.owner = owner
    const window = this.createWindow('uouo.work', owner)
    this.office = window
    this.bindNavigation(window.webContents, trustedOrigin)
    window.once('closed', () => {
      if (this.office === window) {
        this.office = undefined
        this.officeUrl = undefined
      }
      this.returnToOwner()
    })
    owner.hide()
    try { await window.loadURL(officeUrl.href) }
    catch (error) {
      if (this.office === window) this.closeOffice(true)
      const aborted = error instanceof Error && 'code' in error && error.code === 'ERR_ABORTED'
      if (!aborted) throw error
    }
    if (!window.isDestroyed()) { window.show(); window.focus() }
  }

  /** @returns whether the owned Office window is currently alive. */
  isOfficeOpen(): boolean { return this.office !== undefined && !this.office.isDestroyed() }

  /** Bring Office to the foreground when it is open. */
  focusOffice(): boolean {
    const window = this.office
    if (window === undefined || window.isDestroyed()) return false
    window.show()
    window.focus()
    return true
  }

  /**
   * Open the Host-created OAuth URL in the Office partition and show the window before navigation completes.
   * A non-aborted navigation failure leaves the window visible and throws `UouoAuthorizationPageLoadError`; the
   * caller can retain the waiting attempt so the user can copy its authorization URL.
   * @param authorizeUrl - Host-created OAuth URL validated against `origin`.
   * @param redirectUri - exact loopback callback accepted for this attempt.
   * @param origin - trusted Uouo Work origin.
   */
  async openAuthorization(authorizeUrl: string, redirectUri: string, origin: string): Promise<void> {
    if (this.disposed) throw new Error('Uouo Work window manager is disposed')
    const trustedOrigin = validateUouoOrigin(origin)
    const authorize = new URL(authorizeUrl)
    const callback = new URL(redirectUri)
    const expectedState = authorize.searchParams.get('state')
    if (authorize.origin !== trustedOrigin || authorize.username !== '' || authorize.password !== ''
      || !isLoopbackCallback(callback) || callback.pathname !== '/uouo/oauth/callback'
      || callback.search !== '' || callback.hash !== '' || expectedState === null || expectedState.length < 32) {
      throw new Error('Uouo Work authorization URL is invalid')
    }
    this.closeAuthorization()
    const window = this.createWindow('uouo.work sign in')
    this.authorization = window
    this.bindNavigation(window.webContents, trustedOrigin, callback.href, expectedState)
    window.once('closed', () => { if (this.authorization === window) this.authorization = undefined })
    const navigation = window.loadURL(authorize.href)
    window.show()
    window.focus()
    try { await navigation }
    catch (error) {
      const aborted = error instanceof Error && 'code' in error && error.code === 'ERR_ABORTED'
      if (!aborted) throw new UouoAuthorizationPageLoadError(error)
    }
    if (!window.isDestroyed()) { window.show(); window.focus() }
  }

  /** Close the Office view and optionally restore the owning Harness window. */
  closeOffice(returnToAgent: boolean): void {
    const window = this.office
    this.office = undefined
    this.officeUrl = undefined
    if (window === undefined || window.isDestroyed()) {
      if (returnToAgent) this.returnToOwner()
      return
    }
    this.closingForModeSwitch = !returnToAgent
    window.close()
    if (returnToAgent) this.returnToOwner()
  }

  /** Close the OAuth window without changing Office mode. */
  closeAuthorization(): void {
    const window = this.authorization
    this.authorization = undefined
    if (window !== undefined && !window.isDestroyed()) window.close()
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

  /** Dispose owned windows and their persistent session handlers during Desktop shutdown. */
  dispose(): void {
    this.disposed = true
    this.closeAuthorization()
    this.closeOffice(false)
    this.owner = undefined
  }

  private createWindow(title: string, owner?: DesktopOwner): BrowserWindow {
    const browserSession = session.fromPartition(UOUOWORK_PARTITION)
    browserSession.setPermissionRequestHandler((_webContents, _permission, callback) => { callback(false) })
    browserSession.setPermissionCheckHandler(() => false)
    const bounds = owner?.getBounds()
    const width = bounds?.width ?? 1280
    const height = bounds?.height ?? 820
    const window = new BrowserWindow({ ...(bounds ?? { width, height }), minWidth: Math.min(800, width),
      minHeight: Math.min(600, height),
      show: false, title, webPreferences: { session: browserSession, sandbox: true, contextIsolation: true,
        nodeIntegration: false, webSecurity: true, spellcheck: true } })
    if (owner?.isFullScreen()) window.setFullScreen(true)
    else if (owner?.isMaximized()) window.maximize()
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

  private bindNavigation(contents: WebContents, trustedOrigin: string, callbackUrl?: string, expectedState?: string): void {
    const allow = (value: string): boolean => {
      const action = parseUouoModeLink(value)
      if (action !== undefined) {
        this.onModeAction(action)
        return false
      }
      try {
        const destination = new URL(value)
        return (destination.origin === trustedOrigin
          || (callbackUrl !== undefined && expectedState !== undefined
            && isValidCallback(destination, callbackUrl, expectedState)))
          && destination.username === '' && destination.password === ''
      } catch { return false }
    }
    contents.on('will-navigate', (event, url) => { if (!allow(url)) event.preventDefault() })
    contents.on('will-redirect', (event, url) => { if (!allow(url)) event.preventDefault() })
    contents.on('render-process-gone', () => {
      if (this.office?.webContents === contents) this.closeOffice(true)
      if (this.authorization?.webContents === contents) this.closeAuthorization()
    })
  }

  private returnToOwner(): void {
    if (this.closingForModeSwitch) { this.closingForModeSwitch = false; return }
    const owner = this.owner
    if (owner !== undefined && !owner.isDestroyed()) { owner.show(); owner.focus() }
  }
}

const officePagePaths: Record<UouoWorkPage, string> = {
  messages: '/messages',
  settings: '/settings/profile',
  profile: '/settings/profile',
  admin: '/organization-admin/overview',
}

/** Build the trusted Office URL for one allowlisted menu page. */
function createOfficeUrl(origin: string, tenantId: string | null | undefined, page: UouoWorkPage): URL {
  const url = new URL(officePagePaths[page], origin)
  url.searchParams.set('dsh_client', '1')
  if (tenantId !== undefined && tenantId !== null) url.searchParams.set('tenant_id', tenantId)
  return url
}

function isLoopbackCallback(url: URL): boolean {
  return url.protocol === 'http:' && isLoopbackHost(url.hostname)
    && url.username === '' && url.password === ''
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
