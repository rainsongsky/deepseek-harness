vi.mock('../src/web-document.ts', () => ({
  serveWebDocument: vi.fn(), forwardWebRequest: vi.fn(), removeLegacyHostCookies: async () => {},
}))
/** Welcome startup uses the Host before transitioning to the workspace. */

import { afterEach, expect, it, vi } from 'vitest'
import type { BrowserWindowConstructorOptions } from 'electron'
import type { DesktopLocale } from '../src/locale.ts'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {
  UouoAccountSnapshot, UouoHostConnectionId, UouoHostDirectory, UouoLoginAttemptId, UouoLoginRequest, UouoLogoutResult,
  UouoTenantId, UouoUserId,
} from '@deepseek-ai/dsh-uouowork-account/types'
import type { WelcomeOperations } from '../src/welcome-api.ts'
import { WELCOME_IPC } from '../src/welcome-api.ts'
import { DESKTOP_IPC } from '../src/ipc.ts'
import { createUouoLoginUrl, type UouoModeAction } from '../src/uouowork-window.ts'

const state = vi.hoisted(() => ({
  appListeners: new Map<string, (...args: unknown[]) => void>(),
  dialogLocale: undefined as (() => DesktopLocale) | undefined,
  beforeRead: vi.fn(async () => {}),
  beforeWelcome: vi.fn(async () => {}),
  copy: vi.fn(),
  accountListener: undefined as ((value: UouoAccountSnapshot) => void) | undefined,
  accountState: vi.fn<() => Promise<UouoAccountSnapshot>>().mockResolvedValue({
    status: 'signed-out', user: null, tenants: [], activeTenantId: null, attempt: null,
  }),
  startLogin: vi.fn<() => Promise<UouoLoginRequest>>(),
  startHostLinkReauthentication: vi.fn<(tenantId: UouoTenantId) => Promise<UouoLoginRequest>>(),
  cancelLogin: vi.fn<() => Promise<UouoAccountSnapshot>>(),
  hostDirectory: vi.fn<() => Promise<UouoHostDirectory>>().mockResolvedValue({ hosts: [], activeHostId: null }),
  selectHostConnection: vi.fn(async (_hostId: UouoHostConnectionId) => undefined),
  openAuthorization: vi.fn<(...args: unknown[]) => Promise<void>>().mockResolvedValue(undefined),
  openAuthorizationInSystemBrowser: vi.fn<(...args: unknown[]) => Promise<void>>().mockResolvedValue(undefined),
  focusAuthorization: vi.fn<() => boolean>().mockReturnValue(false),
  closeAuthorization: vi.fn(),
  closeOffice: vi.fn(),
  openLoginPage: vi.fn<(...args: unknown[]) => Promise<void>>().mockResolvedValue(undefined),
  logoutBrowserSession: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  clearAccountStorage: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  syncAccountSession: vi.fn<(origin: string) => Promise<void>>().mockResolvedValue(undefined),
  clearDefaultSessionOrigins: vi.fn<(origins: readonly string[]) => Promise<void>>().mockResolvedValue(undefined),
  modeAction: undefined as ((action: UouoModeAction) => void) | undefined,
  authorizationClosed: undefined as (() => void) | undefined,
  hideWorkspace: vi.fn(),
  quit: vi.fn(),
  startHost: vi.fn().mockResolvedValue({ url: 'http://127.0.0.1:3080/', injections: [], authenticationCookie: 'dsh-desktop-session=fixture' }),
  stopHost: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  loadWorkspace: vi.fn<(url: string) => Promise<void>>().mockResolvedValue(undefined),
  showWorkspace: vi.fn(),
  showInactiveWorkspace: vi.fn(),
  focusWorkspace: vi.fn(),
  moveTopWorkspace: vi.fn(),
  openDevTools: vi.fn(),
  closeWelcome: vi.fn(),
  welcomeClose: vi.fn(),
  workspaceClose: vi.fn(),
  welcomeContents: { mainFrame: {}, send: vi.fn() },
  minimizeWelcome: vi.fn(),
  welcomeLocale: undefined as DesktopLocale | undefined,
  preference: 'zh',
  themePreference: 'system',
  hasApiKey: false,
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  listeners: new Map<string, (...args: unknown[]) => void>(),
  messageBox: vi.fn(async (..._args: unknown[]) => ({ response: 0, checkboxChecked: false })),
  contents: undefined as { mainFrame: { url: string } } | undefined,
  windowOptions: undefined as BrowserWindowConstructorOptions | undefined,
  menu: vi.fn(),
  operations: undefined as WelcomeOperations | undefined,
  nativeTheme: { themeSource: 'system', shouldUseDarkColors: false, on: vi.fn(), removeListener: vi.fn() },
}))

vi.mock('../src/crash-report.ts', async importOriginal => ({
  ...await importOriginal<typeof import('../src/crash-report.ts')>(),
  writeCrashReport: vi.fn(async () => undefined),
  pruneCrashReports: vi.fn(async () => {}),
}))
vi.mock('electron', () => ({
  clipboard: { writeText: state.copy },
  app: {
    isPackaged: false,
    name: 'Harness',
    requestSingleInstanceLock: () => true,
    setAsDefaultProtocolClient: vi.fn(),
    commandLine: { getSwitchValue: () => '' },
    whenReady: () => Promise.resolve(),
    getLocale: () => 'en',
    getVersion: () => '1.0.0',
    setAboutPanelOptions: vi.fn(),
    getAppPath: () => '/development-app',
    getPath: (name: string) => name === 'userData' ? '/desktop-user-data' : `/development-${name}`,
    setAppLogsPath: vi.fn(),
    getPreferredSystemLanguages: () => ['en-US'],
    on: (name: string, callback: (...args: unknown[]) => void) => { state.appListeners.set(name, callback) },
    quit: state.quit,
    exit: vi.fn(),
  },
  powerMonitor: { on: vi.fn(), off: vi.fn() },
  BrowserWindow: class {
    constructor(options: BrowserWindowConstructorOptions) { state.windowOptions = options }
    private ready: (() => void) | undefined
    webContents = { mainFrame: { url: 'dsh-app://app/' }, setWindowOpenHandler: vi.fn(),
      on: vi.fn(), once: vi.fn(), send: vi.fn(), openDevTools: state.openDevTools }
    static getAllWindows() { return [] }
    once(name: string, callback: () => void) { if (name === 'ready-to-show') this.ready = callback; return this }
    on(name: string, callback: () => void) {
      if (name === 'close') state.workspaceClose.mockImplementation(callback)
      return this
    }
    isDestroyed() { return false }
    isMinimized() { return false }
    isVisible() { return true }
    isFocused() { return true }
    restore = vi.fn()
    focus = state.focusWorkspace
    moveTop = state.moveTopWorkspace
    hide = state.hideWorkspace
    setBackgroundColor = vi.fn()
    show = state.showWorkspace
    showInactive = state.showInactiveWorkspace
    async loadURL(url: string) { state.contents = this.webContents; await state.loadWorkspace(url); this.ready?.() }
  },
  nativeTheme: state.nativeTheme,
  session: { defaultSession: {
    on: vi.fn(), cookies: {},
    setPermissionCheckHandler: vi.fn(), setPermissionRequestHandler: vi.fn(), webRequest: { onBeforeSendHeaders: vi.fn() },
  } },
  protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
  ipcMain: {
    handle: (name: string, callback: (...args: unknown[]) => unknown) => { state.handlers.set(name, callback) },
    on: (name: string, callback: (...args: unknown[]) => void) => { state.listeners.set(name, callback) },
  },
  dialog: { showErrorBox: vi.fn(), showMessageBox: vi.fn() },
  Menu: { buildFromTemplate: state.menu, setApplicationMenu: vi.fn() },
  nativeImage: { createFromPath: (path: string) => ({ path, resize: (size: Electron.Size) => ({ path, ...size }) }) },
}))
// The Windows tray relabels through Menu as well; keep the menu call counts below platform-neutral.
vi.mock('../src/tray.ts', () => ({ DesktopTray: class { relabel() {} dispose() {} } }))

vi.mock('../src/paths.ts', () => ({ resolveDesktopPaths: () => ({ profile: '/profile' }) }))
vi.mock('../src/settings.ts', () => ({ readDesktopSettings: () => ({ linuxTrayEnabled: false, updates: { allowTestAuthPopupWindow: false } }) }))
vi.mock('../src/login-shell-environment.ts', async importOriginal => ({
  ...await importOriginal<typeof import('../src/login-shell-environment.ts')>(),
  readDesktopLoginShellEnvironment: async (base: NodeJS.ProcessEnv) => ({ environment: base, failures: [] }),
}))
vi.mock('../src/project-manager.ts', () => ({ DesktopProjectManager: class {
  applyRelease = vi.fn(async () => {})
  canRecoverProfile = vi.fn(() => true)
} }))
vi.mock('../src/host-process.ts', () => ({
  DesktopHostProcess: class {
    start = state.startHost
    stop = state.stopHost
    fetch() {
      return Promise.resolve(Response.json({
        loggedIn: false, hasApiKey: state.hasApiKey, writable: true, localePreference: state.preference,
        themePreference: state.themePreference,
      }))
    }
  },
}))
vi.mock('../src/uouowork-window.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/uouowork-window.ts')>()
  return {
    ...actual,
    DesktopUouoWorkWindows: class {
      constructor(onModeAction: (action: UouoModeAction) => void) { state.modeAction = onModeAction }
      openAuthorization = state.openAuthorization
      openAuthorizationInSystemBrowser = state.openAuthorizationInSystemBrowser
      closeAuthorization = state.closeAuthorization
      closeOffice = state.closeOffice
      focusAuthorization = state.focusAuthorization
      openLoginPage = state.openLoginPage
      logoutBrowserSession = state.logoutBrowserSession
      clearAccountStorage = state.clearAccountStorage
      syncAccountSession = state.syncAccountSession
      clearDefaultSessionOrigins = state.clearDefaultSessionOrigins
      openOffice = vi.fn(async () => {})
      isOfficeOpen = vi.fn(() => false)
      focusOffice = vi.fn(() => false)
      dispose = vi.fn()
    },
  }
})
vi.mock('../src/welcome-backend.ts', () => ({
  connectDesktopWelcome: () => ({
    analyticsEnabled: async () => false,
    readLocalePreference: async () => state.preference,
    read: async () => {
      await state.beforeRead()
      return { loggedIn: false, hasApiKey: state.hasApiKey, writable: true,
        localePreference: state.preference, themePreference: state.themePreference }
    },
    save: async () => ({ ok: true }),
    account: {
      getServiceOrigin: async () => 'https://example.test',
      createOfficeSessionHandoff: async () => ({ ticket: 'T'.repeat(43), verifier: 'V'.repeat(43),
        expiresAt: new Date(Date.now() + 60_000).toISOString() }),
      getSnapshot: state.accountState,
      getHostDirectory: state.hostDirectory,
      selectHostConnection: state.selectHostConnection,
      listHostEndpoints: async () => ['https://linked.example.test'],
      startLogin: state.startLogin,
      startHostLinkReauthentication: state.startHostLinkReauthentication,
      cancelLogin: state.cancelLogin,
      logout: async (): Promise<UouoLogoutResult> => ({ state: await state.accountState(), revocation: 'no-session' }),
      switchTenant: async () => state.accountState(),
      watch: (listener: (value: UouoAccountSnapshot) => void, _failed: () => void) => {
        state.accountListener = listener
        return () => {}
      },
    },
  }),
}))
vi.mock('node:fs/promises', async importOriginal => ({
  ...await importOriginal<typeof import('node:fs/promises')>(),
  readFile: vi.fn(async () => '{}'),
}))
vi.mock('../src/update-dialog.ts', () => ({ DesktopUpdateDialog: class {
  constructor(_preload: string, locale: () => DesktopLocale) { state.dialogLocale = locale }
  show = state.messageBox
  dispose() {}
} }))
vi.mock('../src/update-coordinator.ts', () => ({ DesktopUpdateCoordinator: class {
  state = { phase: 'idle' }
  check = vi.fn(async () => this.state)
  dispose = vi.fn()
} }))
vi.mock('../src/welcome-window.ts', () => ({
  openWelcomeWindow: async (locale: DesktopLocale, operations: WelcomeOperations) => {
    state.welcomeLocale = locale
    state.operations = operations
    await state.beforeWelcome()
    return { on: (name: string, callback: () => void) => {
      if (name === 'close') state.welcomeClose.mockImplementation(callback)
    }, once: vi.fn(), minimize: state.minimizeWelcome, close: state.closeWelcome, isDestroyed: () => false,
    isMinimized: () => false, isVisible: () => true, isFocused: () => true,
    show: vi.fn(), hide: vi.fn(), focus: vi.fn(), webContents: state.welcomeContents }
  },
}))

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it.each([['darwin', false], ['linux', false], ['win32', true]] as const)('starts welcome onboarding without carrying update focus into login or skip (%s, updated=%s)', async (platform, updated) => {
  vi.resetModules()
  vi.clearAllMocks()
  state.preference = 'zh'
  state.themePreference = updated ? 'dark' : 'light'
  state.hasApiKey = false
  state.operations = undefined
  state.modeAction = undefined
  state.authorizationClosed = undefined
  state.accountState.mockResolvedValue({ status: 'signed-out', user: null, tenants: [], activeTenantId: null, attempt: null })
  state.startLogin.mockReset()
  state.cancelLogin.mockReset()
  state.hostDirectory.mockReset().mockResolvedValue({ hosts: [], activeHostId: null })
  state.selectHostConnection.mockReset()
  state.syncAccountSession.mockReset().mockResolvedValue(undefined)
  state.clearDefaultSessionOrigins.mockReset().mockResolvedValue(undefined)
  state.openAuthorization.mockReset().mockResolvedValue(undefined)
  state.openAuthorizationInSystemBrowser.mockReset().mockResolvedValue(undefined)
  state.focusAuthorization.mockReset().mockReturnValue(false)
  vi.stubGlobal('process', { ...process, platform, argv: updated ? ['desktop', '--updated'] : process.argv })
  vi.useFakeTimers()
  vi.stubEnv('DSH_CLIENT_VERSION', '1.2.3')
  vi.stubEnv('DSH_DESKTOP_DEV_PROJECT_DIR', '/development-profile')
  vi.stubEnv('DSH_DESKTOP_NODE_BINARY', '/runtime/node')
  vi.stubEnv('DSH_DESKTOP_PNPM_ENTRY', '/runtime/pnpm')
  vi.stubEnv('DSH_DESKTOP_DSH_DIR', '/runtime/dsh')
  vi.stubEnv('DSH_DESKTOP_PRIMARY_RUNTIME_DIR', '/runtime/primary-runtime')
  vi.stubEnv('DSH_DESKTOP_HOST_INSPECT_PORT', undefined)
  vi.stubEnv('DSH_DESKTOP_OPEN_DEVTOOLS', '0')
  vi.stubEnv('DSH_DESKTOP_MANDATORY_UPDATE_CONFIG', undefined)
  vi.stubEnv('DSH_DESKTOP_UPDATE_JOURNAL_DIR', undefined)
  const reading = Promise.withResolvers<undefined>()
  const loading = Promise.withResolvers<undefined>()
  state.beforeRead.mockReturnValueOnce(reading.promise)
  state.beforeWelcome.mockImplementationOnce(async () => {
    expect(state.nativeTheme.themeSource).toBe(state.themePreference)
    await loading.promise
  })
  const activate = () => {
    state.appListeners.get('second-instance')!(undefined, [...process.argv])
    state.appListeners.get('open-url')!({ preventDefault: vi.fn() }, 'dsh://open')
  }
  await import('../src/main.ts')
  await vi.waitFor(() => { expect(state.beforeRead).toHaveBeenCalledOnce() })
  try {
    activate()
    expect(state.showWorkspace).not.toHaveBeenCalled()
    reading.resolve(undefined)
    await vi.waitFor(() => { expect(state.beforeWelcome).toHaveBeenCalledOnce() })
    activate()
    expect(state.showWorkspace).not.toHaveBeenCalled()
  } finally {
    reading.resolve(undefined)
    loading.resolve(undefined)
  }
  await vi.waitFor(() => { expect(state.operations).toBeDefined() })
  expect(state.startHost).toHaveBeenCalledOnce()
  expect(state.loadWorkspace).toHaveBeenCalledExactlyOnceWith('dsh-app://app/')
  expect(state.showWorkspace).not.toHaveBeenCalled()
  state.loadWorkspace.mockClear()
  expect(state.welcomeLocale).toMatchObject({ id: 'zh-CN' })
  expect(await state.operations!.takeNotice()).toBeUndefined()
  expect(state.dialogLocale!().id).toBe('zh-CN')
  const attemptId = brandString<UouoLoginAttemptId>('login')
  const authorizeUrl = 'https://example.test/harness/authorize?state=0123456789abcdef0123456789abcdef'
  const redirectUri = 'http://127.0.0.1:3081/uouo/oauth/callback'
  const waiting: UouoAccountSnapshot = { status: 'signed-out', user: null, tenants: [], activeTenantId: null,
    attempt: { id: attemptId, phase: 'waiting' } }
  state.startLogin.mockResolvedValue({ attemptId, authorizeUrl, redirectUri })
  state.accountState.mockResolvedValue(waiting)
  await state.operations!.startSignIn()
  expect(state.openAuthorizationInSystemBrowser).toHaveBeenCalledExactlyOnceWith(authorizeUrl, redirectUri,
    'https://example.test', 'http://127.0.0.1:3082')
  const loginUrl = createUouoLoginUrl(authorizeUrl, 'https://example.test')
  await state.operations!.copySignInLink(attemptId)
  const lightLogin = new URL(loginUrl)
  lightLogin.searchParams.set('theme', 'light')
  expect(state.copy).toHaveBeenCalledExactlyOnceWith(lightLogin.href)
  state.nativeTheme.shouldUseDarkColors = true
  await state.operations!.copySignInLink(attemptId)
  const darkLogin = new URL(loginUrl)
  darkLogin.searchParams.set('theme', 'dark')
  expect(state.copy).toHaveBeenLastCalledWith(darkLogin.href)
  state.nativeTheme.shouldUseDarkColors = false
  await expect(state.operations!.copySignInLink(brandString<UouoLoginAttemptId>('stale'))).rejects.toThrow('login link is unavailable')
  state.accountState.mockResolvedValue({ ...waiting, attempt: { id: attemptId, phase: 'failed' } })
  await expect(state.operations!.copySignInLink(attemptId)).rejects.toThrow('login link is unavailable')
  expect(state.copy).toHaveBeenCalledTimes(2)
  if (platform === 'linux') {
    const sender = state.welcomeContents
    const caption = state.listeners.get(DESKTOP_IPC.linuxCaption)!
    caption({ sender, senderFrame: {} }, 'dismiss')
    expect(state.minimizeWelcome).not.toHaveBeenCalled()
    caption({ sender, senderFrame: sender.mainFrame }, 'dismiss')
    expect(state.minimizeWelcome).toHaveBeenCalledOnce()
    expect(state.quit).not.toHaveBeenCalled()
    const preventDefault = vi.fn()
    state.welcomeClose({ preventDefault })
    expect(preventDefault).toHaveBeenCalledOnce()
    expect(state.quit).toHaveBeenCalledOnce()
    state.quit.mockClear()
  }
  await state.operations!.skip()
  if (platform === 'linux') {
    const preventDefault = vi.fn()
    state.welcomeClose({ preventDefault })
    expect(preventDefault).toHaveBeenCalledOnce()
    expect(state.quit).toHaveBeenCalledOnce()
    state.quit.mockClear()
  }
  expect(state.loadWorkspace).not.toHaveBeenCalled()
  expect(state.showWorkspace).not.toHaveBeenCalled()
  expect(state.moveTopWorkspace).not.toHaveBeenCalled()
  expect(state.focusWorkspace).not.toHaveBeenCalled()
  expect(state.windowOptions).toMatchObject({
    ...(platform === 'darwin' ? { titleBarStyle: 'default', vibrancy: 'sidebar' } : {}),
    webPreferences: { contextIsolation: true, sandbox: true },
  })
  expect(state.closeWelcome).not.toHaveBeenCalled()
  const signedIn: UouoAccountSnapshot = {
    status: 'signed-in', user: { id: brandString<UouoUserId>('welcome-user'), name: 'User', email: 'user@example.test' },
    tenants: [], activeTenantId: null, attempt: null,
  }
  state.accountListener!(signedIn)
  await vi.waitFor(() => { expect(state.welcomeContents.send).toHaveBeenCalledWith(WELCOME_IPC.state, signedIn) })
  await Promise.resolve()
  await Promise.resolve()
  expect(state.showInactiveWorkspace).not.toHaveBeenCalled()
  expect(state.closeWelcome).not.toHaveBeenCalled()
  state.accountState.mockResolvedValue(signedIn)
  expect(state.quit).not.toHaveBeenCalled()
  expect(state.stopHost).not.toHaveBeenCalled()
  const contents = state.contents as { mainFrame: { url: string }; send: ReturnType<typeof vi.fn> }
  const event = { sender: contents, senderFrame: contents.mainFrame }
  const bootstrap = state.handlers.get(DESKTOP_IPC.localeBootstrap)!
  expect(await bootstrap(event)).toEqual({ languages: ['en-US'], preference: 'zh' })
  state.preference = 'en'
  expect(await bootstrap(event)).toEqual({ languages: ['en-US'], preference: 'en' })
  const changed = state.listeners.get(DESKTOP_IPC.localeChanged)!
  const initialMenus = state.menu.mock.calls.length
  changed({ ...event, senderFrame: {} }, 'en')
  changed(event, 42)
  expect(state.menu).toHaveBeenCalledTimes(initialMenus)
  changed(event, 'en')
  expect(state.dialogLocale!().id).toBe('en')
  expect(state.menu).toHaveBeenCalledTimes(initialMenus + 1)
  expect(await bootstrap(event)).toEqual({ languages: ['en-US'], preference: 'en' })
  state.hasApiKey = true
  const signedOut: UouoAccountSnapshot = {
    status: 'signed-out', user: null, tenants: [], activeTenantId: null, attempt: null,
  }
  state.accountState.mockResolvedValue(signedOut)
  state.hideWorkspace.mockClear()
  state.accountListener!(signedOut)
  await vi.waitFor(() => { expect(state.openLoginPage).toHaveBeenCalledOnce() })
  expect(state.openLoginPage).toHaveBeenCalledWith(expect.anything(), 'https://example.test', 'user@example.test')
  expect(state.clearAccountStorage).toHaveBeenCalledExactlyOnceWith('https://example.test')
  expect(state.hideWorkspace.mock.invocationCallOrder[0]).toBeLessThan(state.openLoginPage.mock.invocationCallOrder[0]!)
  const welcomeCount = state.beforeWelcome.mock.calls.length
  const canceledModeAttemptId = brandString<UouoLoginAttemptId>('agent-mode-login-canceled')
  const modeAttemptId = brandString<UouoLoginAttemptId>('agent-mode-login')
  state.startLogin.mockResolvedValueOnce({ attemptId: canceledModeAttemptId,
    authorizeUrl: 'https://example.test/harness/authorize?state=agent-mode-canceled-0123456789abcdef', redirectUri })
  state.startLogin.mockResolvedValueOnce({ attemptId: modeAttemptId,
    authorizeUrl: 'https://example.test/harness/authorize?state=agent-mode-state-0123456789abcdef01234567', redirectUri })
  state.cancelLogin.mockReset().mockResolvedValue(signedOut)
  state.openAuthorizationInSystemBrowser.mockClear()
  state.closeOffice.mockClear()
  state.modeAction!({ mode: 'agent' })
  await vi.waitFor(() => { expect(state.openAuthorizationInSystemBrowser).toHaveBeenCalledOnce() })
  expect(state.closeOffice).not.toHaveBeenCalled()
  await state.operations!.cancelSignIn(canceledModeAttemptId)
  await vi.waitFor(() => { expect(state.cancelLogin).toHaveBeenCalledOnce() })
  state.authorizationClosed = undefined
  state.accountState.mockResolvedValue({ ...signedOut,
    attempt: { id: canceledModeAttemptId, phase: 'waiting' } })
  state.modeAction!({ mode: 'agent' })
  await vi.waitFor(() => { expect(state.openAuthorizationInSystemBrowser).toHaveBeenCalledTimes(2) })
  expect(state.cancelLogin).toHaveBeenCalledTimes(2)
  expect(state.startLogin).toHaveBeenLastCalledWith(undefined)
  expect(state.beforeWelcome).toHaveBeenCalledTimes(welcomeCount)
  expect(await state.operations!.takeNotice()).toBeUndefined()
  state.accountListener!({ ...signedOut, attempt: { id: modeAttemptId, phase: 'waiting' } })
  await vi.advanceTimersByTimeAsync(0)
  expect(state.openLoginPage).toHaveBeenCalledOnce()
  expect(state.beforeWelcome).toHaveBeenCalledTimes(welcomeCount)
  expect(await state.operations!.takeNotice()).toBeUndefined()
  state.showWorkspace.mockClear()
  state.focusWorkspace.mockClear()
  state.showInactiveWorkspace.mockClear()
  vi.stubEnv('DSH_DESKTOP_OPEN_DEVTOOLS', '1')
  state.accountState.mockResolvedValue(signedIn)
  state.accountListener!(signedIn)
  await vi.waitFor(() => { expect(state.welcomeContents.send).toHaveBeenCalledWith(WELCOME_IPC.state, signedIn) })
  await Promise.resolve()
  expect(state.showWorkspace).not.toHaveBeenCalled()
  expect(state.showInactiveWorkspace).not.toHaveBeenCalled()
  expect(state.focusWorkspace).not.toHaveBeenCalled()
  expect(state.moveTopWorkspace).not.toHaveBeenCalled()
  expect(state.openDevTools).not.toHaveBeenCalled()
  expect(state.closeWelcome).not.toHaveBeenCalled()
  const tenantId = brandString<UouoTenantId>('00000000-0000-4000-8000-000000000001')
  const linkedAccount: UouoAccountSnapshot = { ...signedIn, activeTenantId: tenantId }
  state.accountState.mockResolvedValue(linkedAccount)
  const currentContents = state.contents as { mainFrame: { url: string }; send: ReturnType<typeof vi.fn> }
  const currentEvent = { sender: currentContents, senderFrame: currentContents.mainFrame }
  const remoteEndpoint = new URL('https://linked.example.test/')
  remoteEndpoint.searchParams.set('dsh_client', '1')
  remoteEndpoint.searchParams.set('dsh_surface', 'web')
  remoteEndpoint.searchParams.set('tenant_id', tenantId)
  await state.handlers.get(DESKTOP_IPC.hostNavigation)!(currentEvent, remoteEndpoint.href)
  currentContents.mainFrame.url = remoteEndpoint.href
  await vi.waitFor(() => { expect(state.loadWorkspace).toHaveBeenCalledWith(remoteEndpoint.href) })
  state.loadWorkspace.mockClear()
  const localAttemptId = brandString<UouoLoginAttemptId>('local-target-login')
  state.startHostLinkReauthentication.mockResolvedValueOnce({ attemptId: localAttemptId,
    authorizeUrl: 'https://example.test/harness/authorize?state=local-target-0123456789abcdef01234567', redirectUri })
  state.openAuthorizationInSystemBrowser.mockClear()
  await state.operations!.openLocalAgent()
  expect(state.startHostLinkReauthentication).toHaveBeenLastCalledWith(tenantId)
  expect(state.openAuthorizationInSystemBrowser).toHaveBeenCalledOnce()
  expect(await state.operations!.getLocalAgentTarget()).toEqual({
    enabled: true,
    activeHostId: null,
  })
  expect(state.showWorkspace).not.toHaveBeenCalled()
  state.loadWorkspace.mockClear()
  state.hostDirectory.mockReset().mockRejectedValue(new Error('cloud Host directory unavailable'))
  state.accountListener!(linkedAccount)
  state.appListeners.get('open-url')!({ preventDefault: vi.fn() }, 'dsh://open')
  await vi.waitFor(() => { expect(state.showWorkspace).toHaveBeenCalledOnce() })
  expect(state.loadWorkspace).toHaveBeenCalledExactlyOnceWith('dsh-app://app/')
  currentContents.mainFrame.url = 'dsh-app://app/'
  const localTargetGet = state.handlers.get(DESKTOP_IPC.localAgentTargetGet)!
  expect(await localTargetGet({ sender: currentContents, senderFrame: currentContents.mainFrame })).toEqual({
    enabled: true,
    activeHostId: null,
  })
  expect(state.openDevTools).toHaveBeenCalledOnce()
  expect(state.closeWelcome).toHaveBeenCalledOnce()
  state.appListeners.get('open-url')!({ preventDefault: vi.fn() }, 'dsh://open')
  expect(state.showWorkspace).toHaveBeenCalledTimes(2)
  expect(state.focusWorkspace).toHaveBeenCalledOnce()
  state.clearAccountStorage.mockRejectedValueOnce(new Error('storage unavailable'))
  state.messageBox.mockClear()
  state.showWorkspace.mockClear()
  state.accountListener!(signedOut)
  await vi.waitFor(() => { expect(state.messageBox).toHaveBeenCalledOnce() })
  expect(state.messageBox).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
    title: 'Could not clear Uouo Work sign-in data',
    message: 'Desktop signed you out, but could not clear stored Uouo Work data. Restart Desktop before signing in again.',
  }))
  expect(state.showWorkspace).toHaveBeenCalledOnce()

  state.accountState.mockResolvedValue(linkedAccount)
  const cloudId = brandString<UouoHostConnectionId>('cloud-host')
  const cloudHost = {
    id: cloudId, name: 'Cloud', endpoint: 'https://cloud.example.test', kind: 'cloud' as const, updatedAt: '2026-12-20T00:00:00.000Z',
  }
  const linkedDesktop = {
    id: brandString<UouoHostConnectionId>('linked-desktop'),
    name: 'Linked Desktop',
    endpoint: 'https://linked.example.test',
    kind: 'desktop' as const,
    updatedAt: '2026-12-20T00:00:00.000Z',
  }
  let activeHostId: UouoHostConnectionId | null = null
  state.hostDirectory.mockImplementation(async () => ({ hosts: [cloudHost, linkedDesktop], activeHostId }))
  state.selectHostConnection.mockImplementation(async (hostId: UouoHostConnectionId) => { activeHostId = hostId })
  state.loadWorkspace.mockClear()
  const cloudAttemptId = brandString<UouoLoginAttemptId>('cloud-target-login')
  state.startHostLinkReauthentication.mockResolvedValueOnce({ attemptId: cloudAttemptId,
    authorizeUrl: 'https://example.test/harness/authorize?state=cloud-target-0123456789abcdef01234567', redirectUri })
  state.openAuthorizationInSystemBrowser.mockClear()
  await state.operations!.openCloudAgent()
  expect(state.openAuthorizationInSystemBrowser).toHaveBeenCalledOnce()
  expect(state.selectHostConnection).not.toHaveBeenCalled()
  expect(state.loadWorkspace).not.toHaveBeenCalled()
  state.appListeners.get('open-url')!({ preventDefault: vi.fn() }, 'dsh://open')
  await vi.waitFor(() => { expect(state.selectHostConnection).toHaveBeenCalledOnce() })
  expect(state.selectHostConnection).toHaveBeenCalledExactlyOnceWith(cloudId)
  expect(state.syncAccountSession).toHaveBeenCalledExactlyOnceWith('https://example.test')
  const cloudEndpoint = new URL('https://cloud.example.test/')
  cloudEndpoint.searchParams.set('dsh_client', '1')
  cloudEndpoint.searchParams.set('dsh_surface', 'web')
  cloudEndpoint.searchParams.set('tenant_id', tenantId)
  expect(state.loadWorkspace).toHaveBeenCalledWith(cloudEndpoint.href)
  const linkedEndpoint = new URL('https://linked.example.test/')
  linkedEndpoint.searchParams.set('dsh_client', '1')
  linkedEndpoint.searchParams.set('dsh_surface', 'web')
  linkedEndpoint.searchParams.set('tenant_id', tenantId)
  await state.handlers.get(DESKTOP_IPC.hostNavigation)!(currentEvent, linkedEndpoint.href)
  await vi.waitFor(() => { expect(state.loadWorkspace).toHaveBeenCalledWith(linkedEndpoint.href) })
  currentContents.mainFrame.url = linkedEndpoint.href

  const hostLogout = state.handlers.get(DESKTOP_IPC.hostUouoworkLogout)!
  currentContents.mainFrame.url = 'https://unlinked.example.test/'
  await expect(hostLogout(currentEvent)).rejects.toThrow('Rejected linked Host request')
  expect(state.logoutBrowserSession).not.toHaveBeenCalled()
  currentContents.mainFrame.url = linkedEndpoint.href
  state.logoutBrowserSession.mockClear()
  state.clearAccountStorage.mockClear()
  state.openLoginPage.mockClear()
  await expect(hostLogout(currentEvent)).resolves.toBeUndefined()
  expect(state.logoutBrowserSession).toHaveBeenCalledExactlyOnceWith('https://example.test')
  expect(state.clearAccountStorage).toHaveBeenCalledExactlyOnceWith('https://example.test')
  expect(state.openLoginPage).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'https://example.test', 'user@example.test')

})
