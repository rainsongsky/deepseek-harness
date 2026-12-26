/** Electron shell: desktop project ownership, custom protocol, windows, and lifecycle. */

import { installFileActions } from './file-actions.ts'
import { configurationFailure, channelSaveFailure, configurationMessage } from './update-configuration.ts'
import type { DesktopChannelState, DesktopChannelChangeResult } from '@deepseek-ai/dsh-client-ui-settings-general/types'
import { DesktopUpdateSettings, type DesktopUpdateConfigVersion } from './update-settings.ts'
import { isDesktopUpdateChannel } from './settings-file.ts'
import type { ProductEventMap, ProductEvent } from '@deepseek-ai/dsh-client-product-analytics/types'
import { WINDOWS_TITLEBAR_HEIGHT } from './windows-layout.ts'
import { access, readFile, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { adoptMovedAppImage, installLinuxAppImageEntry } from './linux-appimage-entry.ts'
import { fileURLToPath } from 'node:url'
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  powerMonitor,
  nativeImage,
  nativeTheme,
  protocol,
  session,
  shell,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions,
} from 'electron'
import { resolveDesktopPaths } from './paths.ts'
import { DesktopProjectManager } from './project-manager.ts'
import { createDesktopSharedTextures } from './shared-texture/main.ts'
import { DesktopHostFatalError, DesktopHostProcess, DesktopHostUncleanExitError } from './host-process.ts'
import { DESKTOP_HOST_PORT, DESKTOP_UOUO_CALLBACK_PORT, resolveDesktopHostBindAddress } from './host-bind-address.ts'
import {
  createUouoLoginUrl, DesktopUouoWorkWindows, parseUouoModeLink, validateHostLinkAuthenticationUrl,
  type UouoModeAction,
} from './uouowork-window.ts'
import { installDesktopFileDrag } from './file-drag.ts'
import { installDesktopDirectoryPicker } from './directory-picker.ts'
import { installMicrophonePermissions } from './microphone-permissions.ts'
import { DesktopBackendController } from './backend-controller.ts'
import { DESKTOP_IPC, SCHEME, assertDesktopSender, type DesktopUpdateState, type DesktopUouoOfficeAction } from './ipc.ts'
import { readDeviceInfo } from './device-info.ts'
import { desktopUpdateReadyConfirmation, formatDesktopMessage, resolveDesktopLocale, resolveDesktopStartupLocale } from './locale.ts'
import type { DesktopMessages } from './locale.ts'
import { claimDesktopSingleInstance } from './single-instance.ts'
import { DesktopUpdateCoordinator } from './update-coordinator.ts'
import { prepareDesktopUpdateWindow } from './update-window.ts'
import { DesktopCommandManager } from './command-management.ts'
import { serveWebDocument, forwardWebRequest, removeLegacyHostCookies } from './web-document.ts'
import { DesktopFatalRecovery } from './fatal-recovery.ts'
import { pruneCrashReports, RendererConsoleTail, writeCrashReport, type CrashReportSource } from './crash-report.ts'
import { OperationJournal } from './operation-journal.ts'
import { runOperationReportJob, type OperationReportJobResult } from './operation-report-job.ts'
import { openWelcomeWindow } from './welcome-window.ts'
import { WELCOME_IPC, type WelcomeNotice } from './welcome-api.ts'
import { connectDesktopWelcome, type DesktopWelcomeBackend } from './welcome-backend.ts'
import { DesktopUpdateJournal } from './update-journal.ts'
import { DesktopUpdatePreparationError } from './update-error.ts'
import { DesktopUpdateSchedule, resolveDesktopUpdateScheduleConfig } from './update-schedule.ts'
import { desktopUpdateErrorSummary, presentDesktopUpdate } from './update-presentation.ts'
import { desktopErrorState } from './startup-error.ts'
import { readDesktopLoginShellEnvironment, resolveDesktopLoginShellConfig } from './login-shell-environment.ts'
import { DesktopMandatoryUpdatePolicy, resolveDesktopPolicyConfig, type DesktopPolicyState } from './mandatory-update-policy.ts'
import { desktopClientMetadata, desktopClientVersion } from './client-metadata.ts'

const linkedHostOrigins = new Set<string>()
import { brandString } from '@deepseek-ai/dsh-brand'
import type {
  UouoHostConnectionId,
  UouoLoginAttemptId,
  UouoOfficeSessionHandoff,
  UouoTenantId,
  UouoWorkPage,
} from '@deepseek-ai/dsh-uouowork-account/types'
import { DesktopMandatoryUpdateWindow } from './mandatory-update-window.ts'
import { DesktopPolicyTestAuth } from './policy-test-auth.ts'
import { readDesktopSettings } from './settings.ts'
import { readDesktopLocaleCache, writeDesktopLocaleCache } from './locale-cache.ts'
import { DesktopUpdateDialog, type UpdateDialogOptions } from './update-dialog.ts'
import { readDesktopRuntime } from './runtime-tree.ts'
import { DesktopBrowserGuests } from './browser-guests.ts'
import { installDesktopShortcuts } from './keyboard.ts'
import { DesktopUpdateOverlays } from './update-overlay.ts'
import { DesktopQuitConfirmation } from './quit-confirmation.ts'
import { hasLinuxTrayHost, hasLinuxTrayItem } from './linux-tray.ts'
import { DesktopTray } from './tray.ts'
import { DesktopBackgroundNotice } from './background-notice.ts'
import { resolveCloudAgentHost, resolveDesktopAgentTarget } from './agent-target.ts'

/** Accept only account menu destinations understood by the Desktop Office window. */
function isUouoWorkPage(value: unknown): value is UouoWorkPage {
  return value === 'messages' || value === 'settings' || value === 'profile' || value === 'admin'
}

/** Accept only supported topbar actions before adding one to an Office URL. */
function isUouoOfficeAction(value: unknown): value is DesktopUouoOfficeAction | undefined {
  return value === undefined || value === 'search' || value === 'create-room' || value === 'join-group'
    || value === 'add-friend' || value === 'invite-member'
}

let appImageWork = Promise.resolve()
let canMoveImage = (): boolean => true

function appImageDataHome(): string {
  const data = process.env.XDG_DATA_HOME
  return data && isAbsolute(data) ? data : join(app.getPath('home'), '.local', 'share')
}

let focusPrimaryWindow = (_secondLaunch?: boolean): void => {}
const pendingDesktopDeepLinks: string[] = []
let routeDesktopDeepLink = (value: string): void => { pendingDesktopDeepLinks.push(value) }
app.on('open-url', (event, url) => {
  event.preventDefault()
  routeDesktopDeepLink(url)
})
let stopForRecovery = async (): Promise<void> => { await stopOperationReports() }
let shuttingDown = false
/**
 * Set by quit entries that must not ask: crash recovery exit and restart, and the
 * development restart command. The installer handoff has its own before-quit branch.
 */
let skipQuitConfirmation = false
let windowsLanguage: string | undefined = readDesktopLocaleCache(app.getPath('userData'))
/**
 * Whether the backend has reached ready: false until the first ready, back to
 * false when a restart returns it to starting, frozen during shutdown so a
 * failure while tearing down a ready backend still reads as `running`.
 */
let backendReady = false
/** Error-level console output of the primary window, attached to crash reports. */
const rendererConsole = new RendererConsoleTail()

// Platform-conventional logs directory (macOS ~/Library/Logs/<name>, otherwise under userData);
// set before ready so the first fatal report already resolves under it.
app.setAppLogsPath()

if (process.platform === 'linux' && app.isPackaged) {
  app.on('browser-window-created', (_event, window) => {
    window.setIcon(join(process.resourcesPath, 'icon.png'))
  })
}

function currentDesktopLocale(): ReturnType<typeof resolveDesktopLocale> {
  return resolveDesktopLocale(windowsLanguage ?? app.getLocale())
}
/** Quit without the task confirmation; the caller has already decided the application must stop. */
function quitWithoutConfirmation(): void {
  skipQuitConfirmation = true
  app.quit()
}
const recovery = new DesktopFatalRecovery({
  messages: () => currentDesktopLocale().messages,
  show: options => dialog.showMessageBox(options),
  stop: () => { shuttingDown = true; return stopForRecovery() },
  disablePlugins: async () => {
    const manager = new DesktopProjectManager(resolveDesktopPaths(), runtimeResources())
    const backupPath = await manager.disableAllPlugins()
    console.info('Desktop profile recovery completed:', { profilePatchBackup: backupPath ?? null, homePatch: 'unchanged' })
  },
  exit: () => { quitWithoutConfirmation() },
  restart: () => { app.relaunch(); quitWithoutConfirmation() },
  writeReport: (error, source) => persistCrashReport(error, source),
  revealReport: async (path) => { await access(path); shell.showItemInFolder(path) },
})

let operationJournal: OperationJournal | undefined
let operationReportJob: Promise<OperationReportJobResult> | undefined
let operationReportAbort: AbortController | undefined
let operationReportsStopping = false
let operationReportStop: Promise<void> | undefined

/** Bound application shutdown waiting without claiming that an unresponsive Worker has exited. */
function stopOperationReports(): Promise<void> {
  operationReportStop ??= waitForOperationReports()
  return operationReportStop
}

async function waitForOperationReports(): Promise<void> {
  operationReportsStopping = true
  operationReportAbort?.abort()
  const job = operationReportJob
  if (job === undefined) return
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const exited = await Promise.race([job.then(() => true), new Promise<false>((resolve) => {
      timer = setTimeout(() => { resolve(false) }, 500)
    })])
    if (!exited) console.error('dsh desktop: operation report Worker has not exited; continuing shutdown')
  } finally { clearTimeout(timer) }
}

function persistCrashReport(error: unknown, source: CrashReportSource): Promise<string | undefined> {
  const directory = app.getPath('logs')
  const report = writeCrashReport(directory, {
    operationHistoryPlanned: !shuttingDown && !operationReportsStopping,
    source,
    phase: backendReady ? 'running' : 'startup',
    error,
    ...(error instanceof DesktopHostFatalError && error.diagnostic !== undefined ? { hostDiagnostic: error.diagnostic } : {}),
    rendererConsole: rendererConsole.snapshot(),
    app: {
      name: app.name, version: app.getVersion(), platform: process.platform, arch: process.arch,
      electron: process.versions.electron, node: process.versions.node, locale: currentDesktopLocale().id,
    },
    time: new Date(),
  })
  void report.then((path) => {
    if (path !== undefined && operationReportJob === undefined && !shuttingDown && !operationReportsStopping) {
      operationReportAbort = new AbortController()
      operationReportJob = runOperationReportJob({ reportPath: path, directory: join(app.getPath('userData'), 'plugin-operations'),
        limits: { bytes: 64 * 1024, recordBytes: 4096, records: 100, outputBytes: 64 * 1024 },
        journal: operationJournal?.status() ?? null,
      }, { timeoutMs: 500, cancellationGraceMs: 100 }, operationReportAbort.signal)
      void operationReportJob.finally(() => { operationReportJob = undefined; operationReportAbort = undefined })
    }
  }).catch((_error: unknown) => { /* Basic persistence failure is owned by fatal recovery. */ })
  return report
}

function reportFatal(error: unknown, source: CrashReportSource): void {
  console.error(error)
  if (shuttingDown) {
    // No dialog during shutdown, but the report still records what failed on the way out.
    void persistCrashReport(error, source)
    return
  }
  void recovery.report(error, source).catch(async (failure: unknown) => {
    console.error(failure)
    shuttingDown = true
    await stopOperationReports()
    app.exit(1)
  })
}

protocol.registerSchemesAsPrivileged([{
  scheme: SCHEME,
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: true,
    stream: true,
    codeCache: true,
  },
}])

interface RuntimeResources {
  readonly frameReceiverPath: string
  readonly nodeBin: string
  readonly node: string
  readonly pnpm: string
  readonly dsh: string
}

function runtimeResources(): RuntimeResources {
  const development = !app.isPackaged || process.env.DSH_DESKTOP_DEV_APP === '1'
  const node = process.execPath
  const nodeBin = development ? join(app.getAppPath(), 'scripts', 'node-bin') : join(process.resourcesPath, 'runtime', 'bin')
  const pnpm = (development ? process.env.DSH_DESKTOP_PNPM_ENTRY : undefined)
    ?? (development ? join(app.getAppPath(), 'node_modules', 'pnpm', 'bin', 'pnpm.mjs')
      : join(process.resourcesPath, 'runtime', 'primary-runtime', 'dependencies', 'pnpm', 'bin', 'pnpm.mjs'))
  const dsh = (development ? process.env.DSH_DESKTOP_DSH_DIR : undefined)
    ?? (development ? join(app.getAppPath(), '.desktop-build', 'development', 'project') : join(app.getAppPath(), 'dsh'))
  const nativeRoot = development ? app.getAppPath() : join(process.resourcesPath, 'app.asar.unpacked')
  const frameReceiverPath = join(nativeRoot, 'lib', 'native', `${process.platform}-${process.arch}`, 'frame-forwarding.node')
  return { node, nodeBin, pnpm, dsh, frameReceiverPath }
}

function developmentPrimaryRuntime(): string {
  const directory = process.env.DSH_DESKTOP_PRIMARY_RUNTIME_DIR
  if (directory === undefined || directory === '') {
    throw new Error('dsh desktop: DSH_DESKTOP_PRIMARY_RUNTIME_DIR is required for an unpackaged launch')
  }
  return directory
}

function developmentHostInspectPort(enabled: boolean): number | undefined {
  const configured = process.env.DSH_DESKTOP_HOST_INSPECT_PORT
  if (!enabled || configured === undefined || configured === '') return undefined
  const port = Number(configured)
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
    throw new Error('dsh desktop: DSH_DESKTOP_HOST_INSPECT_PORT must be an integer from 1 through 65535')
  }
  return port
}

/**
 * Opaque chrome fallback matching the built-in sidebar palette (the resolved
 * `--dsw-static-neutral-bluish-900` / `-50` tokens). An approximation for
 * custom themes: Windows captions use the renderer's measured palette over
 * windowsAppearance IPC. The Windows workspace base stays opaque and follows
 * the effective light/dark theme; macOS uses it only while minimized or hidden.
 * @returns the sidebar fill hex for the effective application color scheme.
 */
function chromeFallbackFill(): string {
  return nativeTheme.shouldUseDarkColors ? '#1b1b1c' : '#f9fafb'
}

function createWindow(preload: string, show = false, primary = false): BrowserWindow {
  const window = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 520,
    minHeight: 600,
    show,
    ...(process.platform === 'linux' && primary ? { frame: false, autoHideMenuBar: true } : {}),
    ...(process.platform === 'win32' && primary ? {
      backgroundColor: chromeFallbackFill(),
      titleBarStyle: 'hidden' as const,
      titleBarOverlay: { height: WINDOWS_TITLEBAR_HEIGHT, color: chromeFallbackFill(),
        symbolColor: nativeTheme.shouldUseDarkColors ? '#f9fafb' : '#0f1115' },
    } : {}),
    // Keep the native macOS titlebar above the shared app topbar. Sidebar vibrancy
    // still needs a transparent window background to show through the page.
    ...(process.platform === 'darwin' ? {
      titleBarStyle: 'default' as const,
      vibrancy: 'sidebar' as const,
      // 'active' keeps the vibrancy material stable when the window blurs;
      // 'followWindow' washes the sidebar out behind an unfocused window.
      visualEffectState: 'active' as const,
      backgroundColor: '#00000000',
      // A click on an inactive window also reaches the page, so one click
      // both activates the window and performs the clicked action.
      acceptFirstMouse: true,
    } : {}),
    webPreferences: {
      preload,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      webviewTag: primary,
      devTools: true,
    },
  })
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (['http:', 'https:'].includes(new URL(url).protocol)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  if (process.platform === 'darwin' || process.platform === 'win32' || primary) {
    // Fullscreen hides native window controls; overlays drop their caption clearance.
    const sendFullscreen = (): void => {
      if (!window.isDestroyed()) window.webContents.send(DESKTOP_IPC.windowFullscreen, window.isFullScreen())
    }
    window.on('enter-full-screen', sendFullscreen)
    window.on('leave-full-screen', sendFullscreen)
    // Reloads and navigations re-register the preload listener; resend the
    // current state so a fullscreen reload does not fall back to windowed CSS.
    window.webContents.on('did-finish-load', sendFullscreen)
  }
  if (process.platform === 'linux' && primary) {
    const sendMaximized = (): void => {
      if (!window.isDestroyed()) window.webContents.send(DESKTOP_IPC.linuxMaximized, window.isMaximized())
    }
    window.on('maximize', sendMaximized)
    window.on('unmaximize', sendMaximized)
    window.webContents.on('did-finish-load', sendMaximized)
  }
  if (process.platform === 'win32' && primary) {
    const updateBackground = (): void => {
      if (!window.isDestroyed()) window.setBackgroundColor(chromeFallbackFill())
    }
    nativeTheme.on('updated', updateBackground)
    window.once('closed', () => { nativeTheme.removeListener('updated', updateBackground) })
  }
  if (process.platform === 'darwin') {
    // Deminiaturize reattaches the NSVisualEffectView material late
    // (electron/electron#25368), so a transparent window shows the desktop
    // through the sidebar until then. Paint an opaque base while minimized or
    // hidden so the deminiaturize animation and the reattachment gap show a
    // solid fill; restoring flips back, and the null -> 'sidebar' transition
    // forces the material to reattach.
    const applyBackdrop = (): void => {
      if (window.isDestroyed()) return
      if (window.isMinimized() || !window.isVisible()) {
        window.setVibrancy(null)
        window.setBackgroundColor(chromeFallbackFill())
      } else {
        window.setVibrancy('sidebar')
        window.setBackgroundColor('#00000000')
      }
    }
    window.on('minimize', applyBackdrop)
    window.on('hide', applyBackdrop)
    window.on('restore', applyBackdrop)
    window.on('show', applyBackdrop)
  }
  window.webContents.on('context-menu', (_event, { isEditable, selectionText, editFlags }) => {
    const items: MenuItemConstructorOptions[] = []
    if (isEditable) {
      items.push(
        { role: 'undo', enabled: editFlags.canUndo },
        { role: 'redo', enabled: editFlags.canRedo },
        { type: 'separator' },
        { role: 'cut', enabled: editFlags.canCut },
        { role: 'copy', enabled: editFlags.canCopy },
        { role: 'paste', enabled: editFlags.canPaste },
        { type: 'separator' },
        { role: 'selectAll', enabled: editFlags.canSelectAll },
      )
    } else if (selectionText.length > 0) {
      items.push({ role: 'copy', enabled: editFlags.canCopy })
    }
    // Empty accelerators suppress Electron's default shortcut labels for native roles.
    if (items.length > 0) {
      const messages = currentDesktopLocale().messages
      Menu.buildFromTemplate(items.map(item => ({
        ...item,
        ...(process.platform === 'win32' && item.role !== undefined && item.role in messages
          ? { label: messages[item.role as keyof typeof messages] } : {}),
        accelerator: '',
      }))).popup({ window })
    }
  })
  window.webContents.on('will-navigate', (event, url) => {
    const destination = new URL(url)
    const current = new URL(window.webContents.getURL())
    if (destination.protocol !== `${SCHEME}:`
      && !(destination.protocol === 'http:' && destination.origin === current.origin)
      && !linkedHostOrigins.has(destination.origin)) {
      event.preventDefault()
      if (['http:', 'https:'].includes(destination.protocol)) void shell.openExternal(url)
    }
  })
  return window
}

type PendingAgentTarget = 'local' | 'cloud' | 'selected' | { readonly hostId: UouoHostConnectionId }

async function main(): Promise<void> {
  const desktopSettings = await readDesktopSettings(app.getPath('userData'))
  void pruneCrashReports(app.getPath('logs'))
  const journalDirectory = process.env.DSH_DESKTOP_UPDATE_JOURNAL_DIR
  const updateJournal = journalDirectory === undefined ? undefined : new DesktopUpdateJournal(journalDirectory, app.getVersion())
  const resources = runtimeResources()
  const paths = resolveDesktopPaths()
  const development = !app.isPackaged || process.env.DSH_DESKTOP_DEV_APP === '1'
  const primaryRuntime = development
    ? developmentPrimaryRuntime()
    : join(process.resourcesPath, 'runtime', 'primary-runtime')
  const activeProject = paths.profile
  const manager = new DesktopProjectManager(paths, resources)
  // Dock and Finder launches inherit only launchd's environment; every Host shares one login-shell read.
  const loginShellRead = new AbortController()
  // The probe runs in its own process group, which outlives Desktop unless the read is aborted.
  app.on('will-quit', () => { loginShellRead.abort() })
  const loginShell = readDesktopLoginShellEnvironment(process.env, resolveDesktopLoginShellConfig(process.env), {
    signal: loginShellRead.signal,
  }).then((result) => {
    for (const failure of result.failures) console.warn(`desktop login shell: ${failure.shell} failed (${failure.reason})`)
    return result.environment
  })
  let hostEnvironment: NodeJS.ProcessEnv = process.env
  const prepareHostEnvironment = async (): Promise<void> => {
    const environment = await loginShell
    const extraCaCerts = process.env.DSH_DESKTOP_NODE_EXTRA_CA_CERTS ?? process.env.NODE_EXTRA_CA_CERTS
    hostEnvironment = extraCaCerts === undefined ? environment : { ...environment, NODE_EXTRA_CA_CERTS: extraCaCerts }
  }
  let quitting = false
  let startup: Promise<void> | undefined
  let workspaceRecovery: Promise<void> | undefined
  let mainWindow: BrowserWindow | undefined
  let welcomeWindow: BrowserWindow | undefined
  const installFileDrag = (): (() => Promise<void>) => installDesktopFileDrag(
    event => assertProductSender(event),
    (address, signal) => {
      const host = backend.host
      if (host === undefined) return Promise.reject(new Error('File drag Host unavailable'))
      return host.resolveDragResource(address, signal)
    },
  )
  const fileDragCleanups = new Set([installFileDrag()])
  let fileDragStopped = false
  const disposeFileDrag = async (): Promise<void> => {
    fileDragStopped = true
    const results = await Promise.allSettled([...fileDragCleanups].map(async (release) => {
      await release()
      fileDragCleanups.delete(release)
    }))
    const failure = results.find(result => result.status === 'rejected')
    if (failure?.status === 'rejected') throw failure.reason
  }
  let enteredWorkspace = false
  // NSIS passes --updated when it launches the application after installation.
  let raiseAfterUpdate = process.platform === 'win32' && process.argv.includes('--updated')
  let shellInstallerOwnsQuit = false
  let requireCleanStop = false
  let updateStoppedHost = false
  let updateStopFailure: DesktopHostUncleanExitError | undefined
  let updateState: DesktopUpdateState = { phase: 'idle' }
  let appImagePathLocked = false
  canMoveImage = () => !quitting && !shellInstallerOwnsQuit && !appImagePathLocked
  let channelState: DesktopChannelState | undefined
  const updatePresentation = (state: DesktopUpdateState) => ({ ...presentDesktopUpdate(state),
    ...(channelState?.error === undefined ? {} : { configurationError: channelState.error }) })
  const systemLanguages = app.getPreferredSystemLanguages()
  let locale = windowsLanguage === undefined
    ? resolveDesktopStartupLocale(null, systemLanguages) : resolveDesktopLocale(windowsLanguage)
  windowsLanguage = locale.id
  let mandatoryPolicy: DesktopMandatoryUpdatePolicy | undefined
  let mandatoryUI: DesktopMandatoryUpdateWindow | undefined
  let policyAuth: DesktopPolicyTestAuth | undefined
  let tray: DesktopTray | undefined
  /**
   * The operating system is ending the session: the quit skips its confirmation. Windows sets it
   * on the definitive session-end message. macOS sets it on the power-off notification, which
   * another application can still cancel, so the next focus or show of the main window clears it.
   */
  let sessionEnding = false
  const isQuitting = (): boolean => quitting
  const currentMainWindow = (): BrowserWindow | undefined => mainWindow
  const ordinaryDialogs = new Set<AbortController>()
  const currentDialogWindow = (): BrowserWindow | undefined => welcomeWindow ?? mainWindow
  const updateOverlays = new DesktopUpdateOverlays()
  const updateDialog = new DesktopUpdateDialog(fileURLToPath(new URL('./preload-update-dialog.cjs', import.meta.url)), () => locale, updateOverlays)
  const isMandatory = (): boolean => mandatoryPolicy?.state.blocking === true
  const ordinaryMessageBox = async (options: UpdateDialogOptions,
    parent = currentDialogWindow()): Promise<Electron.MessageBoxReturnValue> => {
    const controller = new AbortController()
    ordinaryDialogs.add(controller)
    try {
      if (parent === undefined) return { response: options.cancelId ?? 0, checkboxChecked: false }
      return await updateDialog.show(parent, { ...options, signal: controller.signal })
    }
    finally { ordinaryDialogs.delete(controller) }
  }
  // Copy comes from the same locale as the update prompts so the dialog
  // chrome and its content never mix languages.
  const showAbout = async (): Promise<void> => {
    await ordinaryMessageBox({ type: 'info', title: locale.messages.aboutMenu, message: locale.messages.aboutProduct,
      detail: formatDesktopMessage(locale.messages.aboutVersion, { version: app.getVersion() }),
      buttons: [locale.messages.updateAcknowledge], cancelId: 0 })
  }
  const commandManager = new DesktopCommandManager({
    resources: process.resourcesPath,
    isPackaged: app.isPackaged,
    isInstalledLocation: () => process.platform !== 'darwin' || app.isInApplicationsFolder(),
    isInstalling: () => updateState.phase === 'installing',
    isQuitting,
    messages: () => currentDesktopLocale().messages,
    show: ordinaryMessageBox,
  })
  const appPreload = fileURLToPath(new URL('./preload-app.cjs', import.meta.url))
  const applicationUrl = `${SCHEME}://app/`
  let hostUrl: string | undefined
  let hostCookie: string | undefined
  let localAgentMode = false
  let localAgentHostBaseline: UouoHostConnectionId | null = null
  const installHostWebSocketCredentialFilter = (ownedHostUrl: string, ownedCookie: string): void => {
    const target = new URL(ownedHostUrl)
    const socketOrigin = `${target.protocol === 'https:' ? 'wss:' : 'ws:'}//${target.host}`
    session.defaultSession.webRequest.onBeforeSendHeaders({ urls: [`${socketOrigin}/*`] }, (details, callback) => {
      if (hostUrl !== ownedHostUrl || hostCookie !== ownedCookie || details.webContentsId !== mainWindow?.webContents.id) {
        callback({})
        return
      }
      let requested: URL
      try { requested = new URL(details.url) }
      catch (_invalidRequestUrl) { callback({}); return }
      if (`${requested.protocol}//${requested.host}` !== socketOrigin) { callback({}); return }
      const headers = Object.fromEntries(Object.entries(details.requestHeaders).map(([name, value]) => [name.toLowerCase(), value]))
      if (headers.origin !== 'dsh-app://app') { callback({ cancel: true }); return }
      callback({ requestHeaders: { ...headers, origin: target.origin, cookie: ownedCookie, 'sec-fetch-site': 'same-origin' } })
    })
  }
  const browserGuests = new DesktopBrowserGuests(() => hostUrl)
  let injections: readonly unknown[] = []
  let welcomeBackend: DesktopWelcomeBackend | undefined
  let reportedLaunch = false
  const readAnalyticsPolicy = async (): Promise<boolean> => {
    try { return await welcomeBackend?.analyticsEnabled() ?? false }
    catch (_policyUnavailable) { return false }
  }
  const track = async <K extends keyof ProductEventMap>(eventName: K, attributes: ProductEventMap[K]): Promise<void> => {
    const event = { eventName, attributes, timestamp: Date.now() } as ProductEvent
    try {
      if (await readAnalyticsPolicy()) await welcomeBackend?.report(event)
    } catch (_error) { /* Analytics cannot interrupt native actions. */ }
  }
  let stopAccount: (() => void) | undefined
  const uouoLoginUrls = new Map<UouoLoginAttemptId, string>()
  let returnedAttempt: UouoLoginAttemptId | undefined
  let pendingWelcomeNotice: WelcomeNotice | undefined
  let previousAccountStatus: string | undefined
  let lastKnownUouoOrigin: string | undefined
  let lastKnownUouoEmail: string | undefined
  let returnToAgentAfterUouoLogin = false
  let pendingAgentTargetAfterUouoLogin: PendingAgentTarget | undefined
  let agentLoginAttemptAfterUouoLogin: UouoLoginAttemptId | undefined
  let linkedHostAccountScope: string | undefined
  let resumeAgentAfterUouoLogin: () => Promise<void> = async () => {}
  let toggleUouoOffice = async (): Promise<void> => {}
  const assertProductSender = (event: IpcMainInvokeEvent): BrowserWindow => {
    assertDesktopSender(event, ['app'])
    if (mainWindow === undefined || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents
      || event.senderFrame === null || event.senderFrame !== mainWindow.webContents.mainFrame) {
      throw new Error('dsh desktop: rejected IPC from an unowned renderer')
    }
    return mainWindow
  }
  const assertLinkedHostSender = async (event: IpcMainInvokeEvent): Promise<BrowserWindow> => {
    const owner = mainWindow
    const sourceFrame = event.senderFrame
    if (owner === undefined || owner.isDestroyed() || event.sender !== owner.webContents || sourceFrame === null
      || sourceFrame !== owner.webContents.mainFrame) throw new Error('Rejected linked Host request')
    let source: URL
    try { source = new URL(sourceFrame.url) }
    catch { throw new Error('Rejected linked Host request') }
    if (!['http:', 'https:'].includes(source.protocol) || welcomeBackend === undefined) {
      throw new Error('Rejected linked Host request')
    }
    const directory = await welcomeBackend.account.getHostDirectory()
    const allowedOrigins = new Set(directory.hosts.map(host => new URL(host.endpoint).origin))
    linkedHostOrigins.clear()
    for (const origin of allowedOrigins) linkedHostOrigins.add(origin)
    if (!allowedOrigins.has(source.origin)) throw new Error('Rejected linked Host request')
    return owner
  }
  const textures = createDesktopSharedTextures(app.getAppPath(), () => mainWindow)
  app.on('child-process-gone', (_event, details) => {
    // A new GPU process can composite on another adapter.
    if (details.type === 'GPU') void textures.reset({ gpuProcessGone: true }).catch((error: unknown) => {
      console.error('Shared textures could not reset after GPU exit', error)
    })
  })
  let navigation: { window: BrowserWindow; url: string; promise: Promise<void> } | undefined
  const navigateMain = (url: string): Promise<void> => {
    const window = mainWindow
    if (quitting || window === undefined || window.isDestroyed()) return Promise.resolve()
    if (navigation?.window === window && navigation.url === url) return navigation.promise
    const next = { window, url, promise: Promise.resolve() }
    next.promise = window.loadURL(url).catch((error: unknown) => {
      if (quitting || shuttingDown || window.isDestroyed() || navigation !== next
        || (error instanceof Error && 'code' in error && error.code === 'ERR_ABORTED')) return
      navigation = undefined
      throw error
    })
    navigation = next
    return next.promise
  }
  let showWelcome: () => Promise<void> = async () => {}
  let handleUouoModeAction: (action: UouoModeAction) => Promise<void> = async () => {}
  let retryUouoOffice: () => void = () => {}
  const uouoWindows = new DesktopUouoWorkWindows((action) => {
    void handleUouoModeAction(action).catch((error: unknown) => { console.error('desktop Uouo mode action failed', error) })
  }, owner => isMandatory() || updateOverlays.input(owner).blocked, () => retryUouoOffice())
  const backend = new DesktopBackendController((onFailure) => {
    const hostTlsCert = process.env.DSH_DESKTOP_HOST_TLS_CERT || undefined
    const hostTlsKey = process.env.DSH_DESKTOP_HOST_TLS_KEY || undefined
    const host = new DesktopHostProcess(resources.node, resources.dsh, activeProject, {
      inspectPort: developmentHostInspectPort(development),
      bindAddress: resolveDesktopHostBindAddress(process.env),
      port: DESKTOP_HOST_PORT,
      callbackPort: DESKTOP_UOUO_CALLBACK_PORT,
      ...(hostTlsCert === undefined || hostTlsKey === undefined ? {} : { tlsCert: hostTlsCert, tlsKey: hostTlsKey }),
      environment: { ...hostEnvironment, DSH_CLIENT_VERSION: desktopClientVersion() },
      primaryRuntime,
      packageManager: resources,
      frameReceiverPath: resources.frameReceiverPath,
      channels: [textures.channel],
      onFailure(error) {
        void textures.dispose().catch((closeError: unknown) => { console.error('Shared texture cleanup failed', closeError) })
        onFailure(error)
      },
      onPluginOperation(record) {
        operationJournal ??= new OperationJournal(join(app.getPath('userData'), 'plugin-operations'), {
          segmentBytes: 256 * 1024, recordBytes: 4096, queuedBytes: 64 * 1024,
        })
        operationJournal.enqueue(JSON.stringify(record))
      },
    })
    return {
      start: async () => {
        const ready = await host.start()
        const cookie = ready.authenticationCookie
        hostCookie = cookie
        hostUrl = ready.url
        installHostWebSocketCredentialFilter(ready.url, cookie)
        void removeLegacyHostCookies(session.defaultSession.cookies, ready.url)
          .catch((error: unknown) => { console.error('desktop: legacy Host cookie cleanup failed', error) })
        if (ready.injections === undefined) throw new Error('Desktop Host did not provide boot injections')
        injections = ready.injections
        welcomeBackend = connectDesktopWelcome(ready.url, cookie, fetch,
          `http://127.0.0.1:${String(DESKTOP_UOUO_CALLBACK_PORT)}`)
        if (!reportedLaunch) { reportedLaunch = true; void track('desktop_app_launch', {}) }
        stopAccount?.()
        linkedHostOrigins.clear()
        linkedHostAccountScope = undefined
        const accountBackend = welcomeBackend.account
        stopAccount = accountBackend.watch((state) => {
          if (quitting) return
          const accountScope = state.status === 'signed-in' && state.user !== null && state.activeTenantId !== null
            ? JSON.stringify([state.user.id, state.activeTenantId]) : undefined
          if (accountScope !== linkedHostAccountScope) {
            linkedHostOrigins.clear()
            linkedHostAccountScope = accountScope
            if (accountScope !== undefined) {
              void accountBackend.listHostEndpoints().then((origins) => {
                if (linkedHostAccountScope !== accountScope) return
                for (const origin of origins) linkedHostOrigins.add(origin)
              }).catch((error: unknown) => {
                console.error('Desktop linked Host permissions could not be refreshed',
                  error instanceof Error ? error.name : 'non-error rejection')
              })
            }
          }
          if (welcomeWindow !== undefined && !welcomeWindow.isDestroyed()) welcomeWindow.webContents.send(WELCOME_IPC.state, state)
          if (state.status === 'signed-in') {
            lastKnownUouoEmail = state.user?.email
            void accountBackend.getServiceOrigin().then((origin) => { lastKnownUouoOrigin = origin })
              .catch((error: unknown) => {
                console.error('desktop Uouo service origin could not be cached',
                  error instanceof Error ? error.name : 'non-error rejection')
              })
            if (state.attempt === null) uouoWindows.closeAuthorization()
          }
          const attempt = state.attempt
          if (returnToAgentAfterUouoLogin && state.status === 'signed-out' && attempt === null
            && agentLoginAttemptAfterUouoLogin !== undefined) {
            returnToAgentAfterUouoLogin = false
            pendingAgentTargetAfterUouoLogin = undefined
            agentLoginAttemptAfterUouoLogin = undefined
          }
          if (attempt?.phase === 'failed' && returnedAttempt !== attempt.id) {
            returnToAgentAfterUouoLogin = false
            pendingAgentTargetAfterUouoLogin = undefined
            agentLoginAttemptAfterUouoLogin = undefined
            returnedAttempt = attempt.id
            uouoWindows.closeAuthorization()
            focusPrimaryWindow()
          }
          if (previousAccountStatus === 'signed-in' && state.status === 'signed-out') {
            void completeUnifiedSignOut().catch((error: unknown) => { console.error('desktop Uouo sign-out cleanup failed', error) })
          }
          previousAccountStatus = state.status
        }, () => {
          // The stream reconnects; a transport failure does not change account state.
        })
      },
      stop: async () => {
        stopAccount?.()
        try { await host.stop(requireCleanStop) }
        catch (error) {
          if (!requireCleanStop || !(error instanceof DesktopHostUncleanExitError)) throw error
          // Installation still rejects the unsuccessful task teardown after resources are released.
          updateStopFailure = error
        } finally {
          // A cleanup failure must not replace the stop outcome.
          await textures.dispose().catch((error: unknown) => { console.error('Shared texture cleanup failed', error) })
        }
      },
      updateTasks: (action: 'inspect' | 'lock' | 'unlock') => host.updateTasks(action),
      inspectQuit: () => host.inspectQuit(),
      resolveDragResource: (address: string, signal?: AbortSignal) => host.resolveDragResource(address, signal),
    }
  }, (state) => {
    if (state.phase !== 'ready') {
      backendReady = false
      hostUrl = undefined
      hostCookie = undefined
    }
    if (state.phase === 'error') reportFatal(state.failure, 'host')
    else if (state.phase === 'ready' && !shuttingDown) backendReady = true
  })

  const updateErrors = new WeakMap<DesktopUpdateState, Promise<void>>()
  const showUpdateFailure = (state: DesktopUpdateState): Promise<void> => {
    if (state.phase !== 'error') return Promise.resolve()
    if (isMandatory()) { mandatoryUI?.sync(); return Promise.resolve() }
    let shown = updateErrors.get(state)
    if (shown === undefined) {
      shown = ordinaryMessageBox({ type: 'error', title: locale.messages.updateFailedTitle,
        message: desktopUpdateErrorSummary(state, locale.messages),
        technicalDetails: state.technicalDetails ?? state.message ?? '' }).then(() => {})
      updateErrors.set(state, shown)
    }
    return shown
  }
  const publishUpdate = (state: DesktopUpdateState): DesktopUpdateState => {
    updateJournal?.state(state)
    updateState = state
    mandatoryUI?.sync()
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send(DESKTOP_IPC.updatesPresentation, updatePresentation(state))
    }
    if (state.phase === 'error' && state.failedOperation !== 'check' && state.failedOperation !== 'configuration') {
      if (state.failedOperation === 'install' && fileDragStopped && !quitting) {
        fileDragCleanups.add(installFileDrag())
        fileDragStopped = false
      }
      const restoreHost = state.failedOperation === 'install' && updateStoppedHost && !quitting
      if (state.failedOperation === 'install' && !quitting) {
        operationReportsStopping = shuttingDown
        operationReportStop = undefined
      }
      shellInstallerOwnsQuit = false
      updateStoppedHost = false
      if (restoreHost) {
        // Only confirmed process exit permits replacement before another installation confirmation.
        const hostReady = backend.start(prepareHostEnvironment)
        startup = hostReady
        const recovery = hostReady.then(async () => {
          if (quitting) return
          // A replacement Host can have a new port, cookie, or boot injections even at the same URL.
          navigation = undefined
          await navigateMain(applicationUrl)
          if (backend.host !== undefined) updateJournal?.action('workspace-ready')
        })
        workspaceRecovery = recovery
        void recovery.catch((error: unknown) => { reportFatal(error, 'main') }).finally(() => {
          if (startup === hostReady) startup = undefined
          if (workspaceRecovery === recovery) workspaceRecovery = undefined
        })
      }
      void showUpdateFailure(state).catch((error: unknown) => { console.error(error) })
    }
    return state
  }

  const readWelcomeState = async () => {
    if (backend.host === undefined || welcomeBackend === undefined) throw new Error('desktop welcome: backend unavailable')
    return welcomeBackend.read()
  }
  stopForRecovery = async () => {
    const reports = stopOperationReports()
    try { await backend.close() }
    finally { await Promise.all([operationJournal?.drain(500), reports]) }
  }

  const reconcileBackend = (): Promise<void> => {
    startup ??= (async () => {
      await navigateMain(applicationUrl)
      await backend.start(async () => {
        await Promise.all([manager.applyRelease(), prepareHostEnvironment()])
      })
      if (backend.host !== undefined) await openInitialWindow()
      if (backend.host !== undefined) updateJournal?.action('workspace-ready')
      // The existing Web document resumes through the boot IPC response.
    })().catch((error: unknown) => {
      updateJournal?.action('workspace-failed')
      reportFatal(error, 'main')
      throw error
    }).finally(() => { startup = undefined })
    return startup
  }

  const manifest: unknown = JSON.parse(await readFile(join(app.getAppPath(), 'package.json'), 'utf8'))
  const defaultChannel = typeof manifest === 'object' && manifest !== null
    && 'dshDesktopUpdateChannel' in manifest && manifest.dshDesktopUpdateChannel === 'develop' ? 'develop' : 'stable'
  const channelSettings = new DesktopUpdateSettings(app.getPath('userData'), defaultChannel)
  const initialChannel = await channelSettings.load()
  let configVersion: DesktopUpdateConfigVersion = initialChannel.kind === 'ready' ? initialChannel.configVersion : '0'
  channelState = {
    channel: initialChannel.kind === 'ready' ? initialChannel.channel : null,
    unlocked: initialChannel.kind === 'ready' ? initialChannel.unlocked : false,
    changing: false,
    ...(initialChannel.kind === 'error' ? { error: configurationFailure(initialChannel.error) } : {}),
  }
  const updateChannel = initialChannel.kind === 'ready' ? initialChannel.channel : 'stable'
  let cachedBundledDshVersion: string | undefined
  const readBundledDshVersion = (): string =>
    cachedBundledDshVersion ??= app.isPackaged ? readDesktopRuntime(resources.dsh).release.version : app.getVersion()
  const updates = new DesktopUpdateCoordinator(
    publishUpdate,
    async () => {
      await commandManager.idle()
      await workspaceRecovery
      await startup?.catch(() => undefined)
      const host = backend.host
      if (host === undefined) throw new DesktopUpdatePreparationError('tasks-unavailable', locale.messages.updateTasksUnavailable)
      const active = await host.updateTasks('inspect')
      const parent = currentDialogWindow()
      if (parent === undefined || !await prepareDesktopUpdateWindow(parent, locale.messages.updateFullscreenTimeout)) return false
      const ready = desktopUpdateReadyConfirmation(locale.messages, updates.state.version ?? '', process.platform)
      const confirmation: Electron.MessageBoxOptions = {
        type: active ? 'warning' : 'info', title: locale.messages.updateTitle,
        message: active ? locale.messages.updateActiveTasks : ready.message,
        detail: active ? locale.messages.updateActiveTasksDetail : ready.detail,
        buttons: active ? [locale.messages.updateStopTasks, locale.messages.updateLater] : [locale.messages.installAndRestart],
        defaultId: 1, cancelId: 1,
      }
      if (isMandatory()) {
        if (!await mandatoryUI?.confirm(updates.state.version ?? '', active)) return false
      } else {
        const result = await updateDialog.show(parent, confirmation)
        if (result.response !== 0 || isMandatory()) return false
      }
      // The update lock rejects new HTTP requests, including analytics intake.
      await track('desktop_upgrade_install_restart_click', {})
      if (backend.host !== host) throw new DesktopUpdatePreparationError('tasks-unavailable', locale.messages.updateTasksUnavailable)
      // Freeze new moves only after confirmation and drain moves accepted while the dialog was open.
      appImagePathLocked = true
      try {
        if (launchIdentity) await appImageWork
        const stillActive = await host.updateTasks('lock')
        if (stillActive && !active) throw new DesktopUpdatePreparationError('tasks-changed', locale.messages.updateTasksChanged)
        mandatoryUI?.preparingRestart(stillActive)
        await disposeFileDrag().catch((error: unknown) => { console.error(error) })
        requireCleanStop = true
        updateStopFailure = undefined
        await Promise.all([backend.stop(), stopOperationReports()])
        updateStoppedHost = true
        // The backend's async cleanup callback can assign this after the reset above.
        const stopFailure = updateStopFailure as DesktopHostUncleanExitError | undefined
        if (stopFailure !== undefined) throw new DesktopUpdatePreparationError('stop-failed', locale.messages.updateStopFailed, stopFailure.message)
        await operationJournal?.drain(500)
        updateJournal?.action('install-confirmed')
        shellInstallerOwnsQuit = true
      } catch (error) {
        operationReportsStopping = shuttingDown
        operationReportStop = undefined
        if (!updateStoppedHost) await host.updateTasks('unlock').catch((unlockError: unknown) => { console.error(unlockError) })
        throw error
      } finally {
        appImagePathLocked = false
        requireCleanStop = false
      }
      return true
    },
    undefined, undefined, undefined,
    (success, reason) => { void track('desktop_upgrade_download_result', { is_success: success, ...reason === undefined ? {} : { error_reason: reason } }) },
    updateChannel,
    undefined,
    () => ({ configVersion, unlocked: channelState?.unlocked ?? false, bundledDshVersion: readBundledDshVersion() }),
  )

  if (initialChannel.kind === 'error') updates.suspendConfiguration(initialChannel.error.path)
  const publishChannel = (state: DesktopChannelState): DesktopChannelState => {
    channelState = state
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send(DESKTOP_IPC.updatesChannelChanged, state)
      window.webContents.send(DESKTOP_IPC.updatesPresentation, updatePresentation(updates.state))
    }
    return state
  }

  const updateSchedule = new DesktopUpdateSchedule(updates, resolveDesktopUpdateScheduleConfig(process.env))

  const downloadUpdate = async (version: string, revision = updates.revision): Promise<DesktopUpdateState> => {
    void track('desktop_upgrade_click', {})
    updateJournal?.action('download-requested')
    const state = await updates.download(version, revision)
    if (state.phase !== 'ready' || quitting) return state
    // Only a completed user-driven download opens this prompt; cancelling installation does not reopen it.
    // A confirmation on a hidden window would go unseen, so it waits for the next show; the mandatory
    // flow keeps its own taskbar and Dock attention instead.
    if (!isMandatory()) await windowShown()
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- A quit can begin while the show is awaited.
    if (quitting) return state
    return updates.install(version, revision)
  }
  const windowShown = (): Promise<void> => new Promise((resolve) => {
    const window = currentDialogWindow()
    if (window === undefined || window.isDestroyed() || window.isVisible()) { resolve(); return }
    window.once('show', () => { resolve() })
    window.once('closed', () => { resolve() })
  })

  protocol.handle(SCHEME, (request) => {
    const url = new URL(request.url)
    // Shell-owned documents live in the application bundle and never pass through the Host.
    if (url.hostname === 'shell') return serveWebDocument(request, join(app.getAppPath(),
      url.pathname === '/design-platform.css' ? 'lib/welcome' : 'renderer'))
    if (url.hostname === 'app') {
      if (url.pathname === '/' || url.pathname === '/index.html' || url.pathname.startsWith('/assets/')
        || ['/favicon.svg', '/manifest.webmanifest'].includes(url.pathname)) {
        return serveWebDocument(request, join(resources.dsh, 'node_modules', '@deepseek-ai', 'dsh-web-frontend', 'dist'))
      }
      if (backend.host === undefined || hostUrl === undefined || hostCookie === undefined) {
        return Promise.resolve(new Response(null, { status: 503 }))
      }
      return forwardWebRequest(request, hostUrl, hostCookie)
    }
    return Promise.resolve(new Response(null, { status: 404 }))
  })

  installDesktopDirectoryPicker(() => mainWindow)
  installMicrophonePermissions(session.defaultSession, () => mainWindow?.webContents)
  const shortcuts = installDesktopShortcuts(() => mainWindow, app.getPath('userData'),
    process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'windows' : 'linux', () => { refreshApplicationMenu() }, window => updateOverlays.input(window),
    process.platform === 'linux' ? (window) => { dismissLinuxWindow(window, () => false) } : undefined)
  app.on('will-quit', () => { shortcuts.dispose() })

  ipcMain.handle(DESKTOP_IPC.boot, async (event) => {
    assertDesktopSender(event, ['app'])
    await startup
    if (backend.host === undefined || hostUrl === undefined) throw new Error('Desktop Host is unavailable')
    return { injections, streamBaseUrl: new URL(hostUrl).origin }
  })

  ipcMain.handle(DESKTOP_IPC.bootFailed, (event, message: unknown) => {
    assertDesktopSender(event, ['app'])
    if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame) {
      throw new Error('dsh desktop: rejected startup failure from a non-primary frame')
    }
    if (typeof message !== 'string') throw new Error('dsh desktop: startup failure must be text')
    reportFatal(new Error(message), 'web-boot')
  })

  ipcMain.handle(DESKTOP_IPC.browserAcquire, (event, workspace: unknown) => {
    assertProductSender(event)
    return browserGuests.acquire(event.sender, workspace)
  })
  ipcMain.handle(DESKTOP_IPC.browserRelease, (event, lease: unknown) => {
    assertProductSender(event)
    return browserGuests.release(event.sender, lease)
  })

  const assertMainApplication = (event: IpcMainInvokeEvent): BrowserWindow => {
    const owner = mainWindow
    if (owner === undefined || event.sender !== owner.webContents || event.senderFrame !== owner.webContents.mainFrame
      || !event.senderFrame.url.startsWith('dsh-app://app/')) throw new Error('Rejected Desktop command')
    return owner
  }
  installFileActions(assertMainApplication, () => hostUrl)
  ipcMain.handle(DESKTOP_IPC.uouoworkOfficeOpen, (event, action: unknown) => {
    assertProductSender(event)
    if (!isUouoOfficeAction(action)) throw new Error('desktop Uouo action: invalid destination')
    return openOfficeMode('messages', action)
  })
  ipcMain.handle(DESKTOP_IPC.localAgentTargetGet, (event) => {
    assertProductSender(event)
    return { enabled: localAgentMode, activeHostId: localAgentHostBaseline }
  })
  ipcMain.handle(DESKTOP_IPC.uouoworkOfficePageOpen, (event, page: unknown) => {
    assertProductSender(event)
    if (!isUouoWorkPage(page)) throw new Error('desktop Uouo page: invalid destination')
    return openOfficeMode(page)
  })
  ipcMain.handle(DESKTOP_IPC.uouoworkAuthorizationOpen, async (event, authorizeUrl: unknown, redirectUri: unknown) => {
    assertProductSender(event)
    if (typeof authorizeUrl !== 'string' || typeof redirectUri !== 'string' || welcomeBackend === undefined) {
      throw new Error('desktop Uouo login: invalid authorization request')
    }
    if (hostUrl === undefined) throw new Error('desktop Uouo login: Host is unavailable')
    const origin = await welcomeBackend.account.getServiceOrigin()
    await uouoWindows.openAuthorizationInSystemBrowser(authorizeUrl, redirectUri, origin,
      `http://127.0.0.1:${String(DESKTOP_UOUO_CALLBACK_PORT)}`)
  })
  ipcMain.handle(DESKTOP_IPC.uouoworkAuthorizationClose, (event) => {
    assertProductSender(event)
    uouoWindows.closeAuthorization()
  })
  ipcMain.handle(DESKTOP_IPC.hostAuthentication, async (event, candidateUrl: unknown) => {
    const owner = mainWindow
    const sourceFrame = event.senderFrame
    if (owner === undefined || owner.isDestroyed() || event.sender !== owner.webContents || sourceFrame === null
      || sourceFrame !== owner.webContents.mainFrame) throw new Error('Rejected Host authentication request')
    const source = new URL(sourceFrame.url)
    const sourceIsApplication = source.protocol === `${SCHEME}:` && source.hostname === 'app'
    if (!sourceIsApplication) await assertLinkedHostSender(event)
    if (typeof candidateUrl !== 'string' || welcomeBackend === undefined) {
      throw new Error('Invalid Host authentication request')
    }
    const account = await welcomeBackend.account.getSnapshot()
    if (account.status !== 'signed-in' || account.activeTenantId === null) {
      throw new Error('Host authentication requires an active Uouo Work account')
    }
    const target = validateHostLinkAuthenticationUrl(candidateUrl, account.activeTenantId)
    await shell.openExternal(target)
  })
  ipcMain.handle(DESKTOP_IPC.hostNavigation, async (event, endpoint: unknown) => {
    const owner = mainWindow
    const sourceFrame = event.senderFrame
    if (owner === undefined || owner.isDestroyed() || event.sender !== owner.webContents || sourceFrame === null
      || sourceFrame !== owner.webContents.mainFrame) throw new Error('Rejected Host navigation request')
    const source = new URL(sourceFrame.url)
    const sourceIsApplication = source.protocol === `${SCHEME}:` && source.hostname === 'app'
    if (!sourceIsApplication) await assertLinkedHostSender(event)
    if (typeof endpoint !== 'string') throw new Error('Invalid Host navigation URL')
    const target = new URL(endpoint)
    const tenantIds = target.searchParams.getAll('tenant_id')
    const validLaunch = target.protocol !== 'dsh-app:' && target.pathname === '/' && target.hash === ''
      && target.searchParams.get('dsh_client') === '1' && target.searchParams.get('dsh_surface') === 'web'
      && target.searchParams.getAll('dsh_client').length === 1 && target.searchParams.getAll('dsh_surface').length === 1
      && [...target.searchParams.keys()].every(key => ['dsh_client', 'dsh_surface', 'tenant_id'].includes(key))
      && (tenantIds.length === 0 || (tenantIds.length === 1 && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(tenantIds[0] ?? '')))
      && target.username === '' && target.password === ''
    if (!validLaunch) throw new Error('Invalid Host navigation URL')
    if (welcomeBackend === undefined) throw new Error('desktop Uouo account is unavailable')
    const account = await welcomeBackend.account.getSnapshot()
    if (account.status !== 'signed-in' || account.activeTenantId === null
      || tenantIds[0] !== account.activeTenantId) throw new Error('Host navigation tenant is not active')
    const allowedOrigins = new Set(await welcomeBackend.account.listHostEndpoints())
    const localHostOrigin = hostUrl === undefined ? null : new URL(hostUrl).origin
    const isLocalHost = target.origin === localHostOrigin
    if (!allowedOrigins.has(target.origin) && !isLocalHost) throw new Error('Host navigation target is not in the account registry')
    if (['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) && target.origin !== localHostOrigin) {
      throw new Error('A loopback Host can only be opened on its own Desktop')
    }
    localAgentMode = isLocalHost
    localAgentHostBaseline = null
    if (isLocalHost) {
      const directory = await welcomeBackend.account.getHostDirectory()
      localAgentHostBaseline = directory.activeHostId
    }
    linkedHostOrigins.clear()
    for (const origin of allowedOrigins) linkedHostOrigins.add(origin)
    const destination = target.origin === localHostOrigin ? applicationUrl : target.href
    void navigateMain(destination).catch((error: unknown) => {
      console.error('Desktop linked Host navigation failed', error instanceof Error ? error.name : 'non-error rejection')
    })
  })
  // Only the main window may synchronize its palette with the native material.
  ipcMain.on(DESKTOP_IPC.nativeThemeSet, (event, source: unknown) => {
    if (mainWindow === undefined || event.sender !== mainWindow.webContents
      || event.senderFrame !== mainWindow.webContents.mainFrame
      || !event.senderFrame.url.startsWith(`${SCHEME}://app/`)) return
    if (source !== 'light' && source !== 'dark' && source !== 'system') return
    nativeTheme.themeSource = source
  })
  ipcMain.handle(DESKTOP_IPC.localeBootstrap, async (event) => {
    if (event.sender !== mainWindow?.webContents || event.senderFrame !== mainWindow.webContents.mainFrame
      || new URL(event.senderFrame.url).origin !== new URL(applicationUrl).origin) {
      throw new Error('desktop welcome: rejected locale request from an unowned frame')
    }
    if (welcomeBackend === undefined) throw new Error('desktop welcome: backend unavailable')
    return { languages: systemLanguages, preference: await welcomeBackend.readLocalePreference() }
  })
  ipcMain.on(DESKTOP_IPC.localeChanged, (event, next: unknown) => {
    const window = mainWindow
    if (window === undefined || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame
      || typeof next !== 'string') return
    const current = resolveDesktopStartupLocale(next, systemLanguages)
    writeDesktopLocaleCache(app.getPath('userData'), current.id)
    if (current.id === locale.id) return
    locale = current
    windowsLanguage = locale.id
    refreshApplicationMenu()
  })
  ipcMain.handle(DESKTOP_IPC.updatesChannelGet, (event) => {
    assertProductSender(event)
    return channelState
  })
  let channelRequests = 0
  const changeChannel = async (channel: unknown, unlock: boolean): Promise<DesktopChannelChangeResult> => {
    if (!isDesktopUpdateChannel(channel)) throw new Error('desktop update: unsupported channel')
    if (channelState === undefined) throw new Error('desktop update: settings are not initialized')
    if (channel === 'nightly' && !channelState.unlocked && !unlock) {
      throw new Error('desktop update: nightly requires explicit confirmation')
    }
    channelRequests++
    publishChannel({ ...channelState, changing: true })
    try {
      const kind = await updates.switchChannel(channel, async () => {
        try {
          const unlocked = channelState?.unlocked === true || unlock
          await channelSettings.save(channel, unlocked)
          configVersion = '1'
          if (channelState !== undefined) channelState = { ...channelState, unlocked }
        } catch (error) {
          if (channelSaveFailure(error) === 'uncertain') {
            configVersion = '0'
            updates.suspendConfiguration('desktop update: settings save outcome is unknown')
            publishChannel({
              channel: updates.selectedChannel,
              unlocked: channelState?.unlocked ?? false,
              changing: true,
              error: 'read',
            })
          }
          throw error
        }
      })
      if (kind === 'applied') void mandatoryPolicy?.check('channel-change', true).catch((error: unknown) => { console.error(error) })
      return {
        kind,
        state: publishChannel({
          channel: updates.selectedChannel,
          unlocked: channelState.unlocked,
          changing: --channelRequests > 0,
        }),
      }
    } catch (error) {
      console.error('desktop update: channel change failed', error)
      const state = publishChannel({ ...channelState, changing: --channelRequests > 0,
        ...(updates.configurationFailure === 'cleanup' ? { error: 'cleanup' as const } : {}) })
      return { kind: 'failed', state, reason: channelSaveFailure(error) }
    }
  }
  ipcMain.handle(DESKTOP_IPC.updatesChannelSet, (event, channel: unknown) => {
    assertProductSender(event)
    return changeChannel(channel, false)
  })
  ipcMain.handle(DESKTOP_IPC.updatesChannelUnlock, (event) => {
    assertProductSender(event)
    return changeChannel('nightly', true)
  })
  ipcMain.handle(DESKTOP_IPC.updatesStatus, (event) => {
    assertProductSender(event)
    return updatePresentation(updates.state)
  })
  ipcMain.handle(DESKTOP_IPC.deviceInfo, (event) => {
    assertProductSender(event)
    return readDeviceInfo()
  })
  ipcMain.handle(DESKTOP_IPC.onboardingApiKey, async (event) => {
    assertProductSender(event)
    return (await readWelcomeState()).hasApiKey
  })
  const fromProductDocument = (event: IpcMainEvent): boolean => {
    const window = mainWindow
    return window !== undefined && !window.isDestroyed() && event.sender === window.webContents
      && event.senderFrame === window.webContents.mainFrame && event.senderFrame.url.startsWith(`${SCHEME}://app/`)
  }
  ipcMain.on(DESKTOP_IPC.onboardingActive, (event, active: unknown) => {
    const window = mainWindow
    if (window === undefined || !fromProductDocument(event) || typeof active !== 'boolean') return
    window.setMinimumSize(active ? 960 : 520, 600)
    if (active) {
      const { width, height } = window.getBounds()
      if (width < 960) window.setSize(960, height)
    }
  })
  ipcMain.on(DESKTOP_IPC.sharedTextureImported, (event, id: unknown, result: unknown) => {
    if (fromProductDocument(event) && typeof id === 'number') textures.rendererImported(id, result)
  })
  ipcMain.on(DESKTOP_IPC.sharedTextureReleased, (event, id: unknown) => {
    if (fromProductDocument(event) && typeof id === 'number') textures.rendererReleased(id)
  })
  ipcMain.handle(DESKTOP_IPC.updatesOpen, async (event) => {
    assertProductSender(event)
    await openUpdatePrompt()
  })

  let configurationPrompt: Promise<void> | undefined
  const showConfigurationError = (): Promise<void> => {
    configurationPrompt ??= Promise.resolve().then(async () => {
      while (channelState?.error !== undefined) {
        const result = await ordinaryMessageBox({ type: 'error', title: locale.messages.updateFailedTitle,
          message: configurationMessage(channelState.error, locale.messages),
          ...{ detail: channelSettings.path,
            buttons: [locale.messages.updateReloadSettings, locale.messages.updateShowSettingsFile, locale.messages.updateClose],
            defaultId: 0, cancelId: 2,
            keepOpenAction: { index: 1, run: () => { shell.showItemInFolder(channelSettings.path) } },
            action: { index: 0, run: async () => {
              if (channelRequests > 0 || channelState === undefined) return false
              channelRequests++
              publishChannel({ ...channelState, changing: true })
              try {
                const loaded = await channelSettings.load()
                if (loaded.kind === 'error') {
                  configVersion = '0'
                  publishChannel({ ...channelState, changing: true, error: configurationFailure(loaded.error) })
                  return false
                }
                configVersion = loaded.configVersion
                channelState = { ...channelState, unlocked: loaded.unlocked }
                await updates.switchChannel(loaded.channel, async () => {})
                publishChannel({
                  channel: updates.selectedChannel,
                  unlocked: loaded.unlocked,
                  changing: true,
                })
                return true
              } catch (error) {
                console.error('desktop update: settings reload failed', error)
                publishChannel({ ...channelState,
                  ...(updates.configurationFailure === 'cleanup' ? { error: 'cleanup' as const } : {}) })
                return false
              } finally {
                publishChannel({ ...channelState, changing: --channelRequests > 0 })
              }
            } } },
        }, mandatoryUI?.confirmationWindow ?? currentDialogWindow())
        if (result.response !== 0) return
      }
    }).finally(() => { configurationPrompt = undefined })
    return configurationPrompt
  }

  let promptOperation: Promise<void> | undefined
  let policyAuthenticationQueued = false
  /** Present check results only while their captured channel revision remains current. */
  const openUpdatePrompt = (manual = false): Promise<void> => {
    if (channelState?.error !== undefined) {
      return showConfigurationError()
    }
    if (authenticationOperation !== undefined) {
      policyAuth?.focus(); updateDialog.focus()
    }
    if (!isMandatory() && (updates.state.phase === 'downloading' || updates.state.phase === 'verifying')) {
      if (updateDialog.isOpen) {
        updateDialog.focus()
        return Promise.resolve()
      }
      const options = { type: 'info' as const, title: locale.messages.updateCheckTitle,
        message: updates.state.phase === 'downloading' ? locale.messages.updateDownloadInProgress : locale.messages.updateVerifying,
        detail: updates.state.phase === 'downloading' ? locale.messages.updateDownloadDetail : '', buttons: [locale.messages.updateClose], cancelId: 0,
      }
      return ordinaryMessageBox(options).then(() => {}).catch(async (error: unknown) => {
        console.error(error)
        try { await dialog.showMessageBox(options) }
        catch (nativeError) { console.error(nativeError) }
      })
    }
    let failedOperation: 'check' | 'download' | 'install' = 'check'
    promptOperation ??= Promise.resolve().then(async () => {
      if (manual) updateJournal?.action('check-requested')
      const joinedPolicyAuthentication = authenticationOperation !== undefined
      if (joinedPolicyAuthentication) await authenticatePolicy()
      if (isMandatory()) {
        mandatoryUI?.focus()
        if (manual) await Promise.all([checkPolicyManually(), updateSchedule.check(true)])
        return
      }
      let controller: AbortController | undefined
      let progress: Promise<unknown> | undefined
      try {
        let state = updates.state
        const revision = updates.revision
        if (manual || state.phase === 'idle' || (state.phase === 'error' && state.failedOperation === 'check')) {
          controller = new AbortController()
          ordinaryDialogs.add(controller)
          const parent = currentDialogWindow()
          progress = parent === undefined ? Promise.resolve() : updateDialog.show(parent, { type: 'info', title: locale.messages.updateCheckTitle,
            message: locale.messages.updateChecking, buttons: [locale.messages.later], cancelId: 0, signal: controller.signal })
          if (!joinedPolicyAuthentication) {
            void checkPolicyManually('deferred').catch((error: unknown) => { console.error(error) })
          }
          state = await updateSchedule.check(true)
        }
        if (revision !== updates.revision) return
        if (isMandatory()) { mandatoryUI?.focus(); return }
        if (state.phase === 'error' && state.failedOperation === 'check') { await showUpdateFailure(state); return }
        if (state.phase === 'idle') {
          await ordinaryMessageBox({ type: 'info', title: locale.messages.updateCheckTitle,
            message: locale.messages.updateCurrent,
            detail: formatDesktopMessage(locale.messages.updateCurrentDetail, { version: app.getVersion() }) })
          return
        }
        if (state.phase === 'ready' || (state.phase === 'error' && state.failedOperation === 'install')) {
          if (state.version !== undefined) {
            failedOperation = 'install'
            await showUpdateFailure(await updates.install(state.version, revision))
          }
          return
        }
        if (state.phase !== 'available' && !(state.phase === 'error' && state.failedOperation === 'download')) return
        if (manual) {
          const result = await ordinaryMessageBox({ title: locale.messages.updateCheckTitle,
            message: formatDesktopMessage(locale.messages.updateAvailable, { version: state.version ?? '' }),
            detail: locale.messages.updateDetail,
            buttons: [locale.messages.updateDownload], cancelId: 1 })
          if (result.response !== 0) return
        }
        if (!isMandatory() && state.version !== undefined) {
          controller?.abort()
          failedOperation = 'download'
          await showUpdateFailure(await downloadUpdate(state.version, revision))
        }
      } finally {
        controller?.abort()
        if (controller !== undefined) ordinaryDialogs.delete(controller)
        await progress
      }
    }).catch((error: unknown) => showUpdateFailure({ phase: 'error', failedOperation,
      message: desktopErrorState(error).message }))
      .finally(() => { promptOperation = undefined; flushQueuedPolicyAuthentication() })
    return promptOperation
  }

  let authenticationOperation: Promise<DesktopPolicyState | undefined> | undefined
  const authenticatePolicy = () => {
    if (authenticationOperation !== undefined) { policyAuth?.focus(); updateDialog.focus() }
    authenticationOperation ??= runPolicyAuthentication().finally(() => { authenticationOperation = undefined })
    return authenticationOperation
  }
  const flushQueuedPolicyAuthentication = (): void => {
    if (!policyAuthenticationQueued || promptOperation !== undefined || authenticationOperation !== undefined
      || isMandatory() || quitting) return
    policyAuthenticationQueued = false
    void authenticatePolicy().catch((error: unknown) => { console.error(error) })
  }
  const queuePolicyAuthentication = (): void => {
    if (!desktopSettings.updates.allowTestAuthPopupWindow) return
    if (authenticationOperation !== undefined) {
      policyAuth?.focus(); updateDialog.focus()
      return
    }
    policyAuthenticationQueued = true
    flushQueuedPolicyAuthentication()
  }
  const runPolicyAuthentication = async () => {
    if (!desktopSettings.updates.allowTestAuthPopupWindow
      || policyAuth === undefined || mandatoryPolicy === undefined || quitting) return undefined
    const parent = mandatoryUI?.confirmationWindow ?? currentDialogWindow()
    if (parent === undefined) return undefined
    const consent = await updateDialog.show(parent, { type: 'info', title: locale.messages.policyLoginTitle,
      message: locale.messages.policyLoginRequired, buttons: [locale.messages.policyLogin, locale.messages.later], cancelId: 1 })
    if (consent.response !== 0 || isQuitting()) return undefined
    const outcome = await policyAuth.login()
    if (isQuitting() || outcome === 'cancelled') return undefined
    if (outcome === 'failed') {
      await updateDialog.show(parent, { type: 'error', title: locale.messages.policyLoginTitle,
        message: locale.messages.policyLoginFailed, buttons: [locale.messages.updateAcknowledge], cancelId: 0 })
      return undefined
    }
    // Drain a pre-login request before asking the server to evaluate the new cookies.
    await mandatoryPolicy.check('login-return')
    if (isQuitting()) return undefined
    return mandatoryPolicy.check('login-return', true)
  }

  const checkPolicyManually = async (authentication: 'immediate' | 'deferred' = 'immediate') => {
    if (authenticationOperation !== undefined) return authenticatePolicy()
    const policy = await mandatoryPolicy?.check('manual', true)
    if (policy?.error !== 'authentication-required' || !desktopSettings.updates.allowTestAuthPopupWindow) return policy
    if (authentication === 'immediate') return authenticatePolicy()
    queuePolicyAuthentication()
    return policy
  }

  const automaticCheck = (): void => {
    if (!quitting) void mandatoryPolicy?.check('foreground-or-resume').catch((error: unknown) => { console.error(error) })
    if (!quitting) void updateSchedule.check().catch((error: unknown) => { console.error(error) })
  }
  powerMonitor.on('resume', automaticCheck)
  app.on('will-quit', () => {
    updateSchedule.dispose()
    powerMonitor.off('resume', automaticCheck)
    updates.dispose()
  })

  const applicationIconPath = development ? join(app.getAppPath(), 'resources', 'icon-windows.png')
    : join(process.resourcesPath, 'icon.png')
  app.setAboutPanelOptions({
    applicationName: 'DeepSeek Harness',
    applicationVersion: app.getVersion(),
    // The release has no separate build number; omit Electron's bundle version.
    version: '',
    copyright: '',
    iconPath: applicationIconPath,
  })
  // A custom application menu replaces Electron's default menu, so macOS needs
  // its standard menus and application hide commands declared explicitly.
  // Keep app.name stable: Electron derives its default userData directory from it.
  const darwin = process.platform === 'darwin'
  // A copy of Electron 44's macOS Edit menu that binds Paste and Match Style to Shift+Command+V
  // (#7782) and keeps Electron's Option+Shift+Command+V as a hidden alias.
  const macEditMenu = (messages: DesktopMessages): MenuItemConstructorOptions => ({ role: 'editMenu', submenu: [
    { role: 'undo' },
    { role: 'redo' },
    { type: 'separator' },
    { role: 'cut' },
    { role: 'copy' },
    { role: 'paste' },
    { role: 'pasteAndMatchStyle', accelerator: 'Shift+Command+V' },
    { role: 'pasteAndMatchStyle', accelerator: 'Option+Shift+Command+V', visible: false, acceleratorWorksWhenHidden: true },
    { role: 'delete' },
    { role: 'selectAll' },
    { type: 'separator' },
    { label: messages.substitutionsMenu, submenu: [
      { role: 'showSubstitutions' },
      { type: 'separator' },
      { role: 'toggleSmartQuotes' },
      { role: 'toggleSmartDashes' },
      { role: 'toggleTextReplacement' },
    ] },
    { label: messages.speechMenu, submenu: [{ role: 'startSpeaking' }, { role: 'stopSpeaking' }] },
  ] })
  const platformMenus = (): MenuItemConstructorOptions[] => darwin
    ? [shortcuts.fileMenu(currentDesktopLocale().messages), macEditMenu(currentDesktopLocale().messages), { role: 'windowMenu' }]
    : [{ role: 'editMenu' }]
  const hideCommands: MenuItemConstructorOptions[] = darwin
    ? [{ role: 'hide', label: currentDesktopLocale().messages.hideApplication },
      { role: 'hideOthers', label: currentDesktopLocale().messages.hideOtherApplications },
      { role: 'unhide', label: currentDesktopLocale().messages.showAllApplications }, { type: 'separator' }]
    : []
  const quitMenuItem = (): MenuItemConstructorOptions => {
    const { messages } = currentDesktopLocale()
    switch (process.platform) {
      case 'linux': return { role: 'quit', label: messages.quitApplication, accelerator: 'Ctrl+Q' }
      case 'darwin': return { role: 'quit', label: messages.quitApplication }
      case 'win32': return { role: 'quit', label: messages.exitApplication }
      default: return { role: 'quit' }
    }
  }
  const applicationItems = (): MenuItemConstructorOptions[] => [
    process.platform === 'win32' || process.platform === 'linux'
      ? { label: currentDesktopLocale().messages.aboutMenu,
        click: () => { void showAbout().catch((error: unknown) => { console.error(error) }) } }
      : { label: currentDesktopLocale().messages.aboutMenu, role: 'about' },
    { type: 'separator' },
    shortcuts.settingsMenuItem(currentDesktopLocale().messages.settingsMenu,
      enteredWorkspace && !isMandatory(), () => { focusPrimaryWindow() }),
    { label: currentDesktopLocale().messages.switchModeMenu,
      click: () => { void toggleUouoOffice().catch((error: unknown) => { console.error(error) }) } },
    { label: currentDesktopLocale().messages.agentTargetMenu, enabled: enteredWorkspace && !isMandatory(),
      click: () => { void showWelcome().catch((error: unknown) => { console.error('desktop Agent target selector could not be opened', error) }) } },
    { type: 'separator' },
    { label: currentDesktopLocale().messages.checkUpdatesMenu, click: () => { void openUpdatePrompt(true) } },
    ...process.platform === 'darwin' || process.platform === 'win32'
      || (process.platform === 'linux' && app.isPackaged && process.env.APPIMAGE && process.getuid?.() !== 0)
      ? [{ label: currentDesktopLocale().messages.cliCommandMenu, click: () => { void commandManager.show() } }] : [],
    { type: 'separator' },
    ...development ? [
      { label: currentDesktopLocale().messages.reloadPageMenu, role: 'reload' as const },
      { label: currentDesktopLocale().messages.restartAppHostMenu, click: () => {
        if (quitting) return
        app.relaunch()
        quitWithoutConfirmation()
      } },
    ] : [],
    { role: 'toggleDevTools', label: currentDesktopLocale().messages.toggleDevToolsMenu },
    { type: 'separator' },
    ...hideCommands,
    quitMenuItem(),
  ]
  const devToolsF12Shortcut: MenuItemConstructorOptions = { role: 'toggleDevTools', visible: false, accelerator: 'F12' }
  const windowsDevToolsShortcuts: MenuItemConstructorOptions[] = [
    { role: 'toggleDevTools', visible: false },
    devToolsF12Shortcut,
  ]
  const refreshApplicationMenu = (): void => {
    const items = (): MenuItemConstructorOptions[] => {
      if (process.platform === 'win32') return windowsDevToolsShortcuts
      // The hidden Quit menu item registers Ctrl+Q for the custom Linux caption.
      if (process.platform === 'linux') return [...windowsDevToolsShortcuts, { ...quitMenuItem(), visible: false }]
      return [{
        label: darwin ? app.name : currentDesktopLocale().messages.application,
        submenu: [...applicationItems(), devToolsF12Shortcut],
      }, ...platformMenus()]
    }
    Menu.setApplicationMenu(Menu.buildFromTemplate(items()))
    tray?.relabel()
  }
  refreshApplicationMenu()
  const trayIconPath = development ? join(app.getAppPath(), 'resources', 'tray-windows.ico') : join(process.resourcesPath, 'tray.ico')
  const createDesktopTray = (): void => {
    // The tray is the way back to a hidden window; without it, relaunching the application still focuses it.
    try {
      tray = new DesktopTray({ iconPath: process.platform === 'linux' ? applicationIconPath : trayIconPath, locale: currentDesktopLocale,
        open: () => { focusPrimaryWindow() }, quit: () => { app.quit() } })
    } catch (error) { console.warn('desktop tray: unavailable', error) }
  }
  if (process.platform === 'win32' || (process.platform === 'linux' && desktopSettings.linuxTrayEnabled && await hasLinuxTrayHost())) createDesktopTray()
  const backgroundNotice = process.platform === 'win32'
    ? new DesktopBackgroundNotice({ markerPath: join(app.getPath('userData'), 'background-close-confirmed'),
      locale: () => locale, show: ordinaryMessageBox, focus: () => { updateDialog.focus() } })
    : undefined
  const quitConfirmation = new DesktopQuitConfirmation({
    locale: () => locale,
    inspect: () => backend.host?.inspectQuit(),
    show: (options) => {
      const owner = process.platform === 'linux' ? currentDialogWindow() : undefined
      if (owner && !owner.isDestroyed() && owner.isVisible() && !owner.isMinimized()) {
        return dialog.showMessageBox(owner, options)
      }
      return dialog.showMessageBox(options)
    },
    // macOS raises the open alert with the application; Electron exposes no handle to the Windows task
    // dialog, so a repeated request there only joins the open decision.
    focus: () => { if (process.platform === 'darwin') app.focus({ steal: true }) },
    // The task dialog draws its main icon at the system icon size; the multi-size ICO yields that
    // size directly, where the 1024 px PNG would be scaled down by GDI.
    ...(process.platform === 'win32' ? { icon: nativeImage.createFromPath(trayIconPath) } : {}),
    // Resize before GTK draws its 48 px message icon to avoid bilinear scaling from the full PNG.
    ...(process.platform === 'linux' ? { icon: nativeImage.createFromPath(applicationIconPath).resize({ width: 48, height: 48 }) } : {}),
  })

  if (process.platform === 'win32' || process.platform === 'linux') {
    ipcMain.handle(DESKTOP_IPC.windowsMenu, (event, name: unknown, x: unknown, y: unknown) => {
      assertDesktopSender(event, ['app'])
      if (mainWindow === undefined || event.sender !== mainWindow.webContents
        || event.senderFrame !== mainWindow.webContents.mainFrame) throw new Error('desktop menu: rejected sender')
      if ((name !== 'application' && name !== 'edit' && !(name === 'terminal' && process.platform === 'linux'))
        || typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)
        || x < 0 || y < 0 || x > 100_000 || y > 100_000) throw new Error('desktop menu: invalid popup request')
      const window = mainWindow
      // Editor-owned history listens to key events rather than Chromium's native undo stack.
      const editItem = (label: string, keyCode: string, modifiers: Array<'control'>, accelerator?: string): MenuItemConstructorOptions => ({
        label,
        ...(accelerator === undefined ? {} : { accelerator }),
        click: () => {
          shortcuts.sendEditingKey(keyCode, modifiers)
        },
      })
      const { messages } = currentDesktopLocale()
      let items: MenuItemConstructorOptions[]
      if (name === 'application') items = applicationItems()
      else if (name === 'terminal') {
        // Synthetic editing keys can send control characters to the foreground process.
        items = [
          { role: 'copy', label: messages.copy },
          { role: 'paste', label: messages.paste },
          { label: messages.selectAll, click: () => { window.webContents.send(DESKTOP_IPC.terminalSelectAll) } },
        ]
      } else items = [
        editItem(messages.undo, 'Z', ['control'], 'Ctrl+Z'),
        editItem(messages.redo, 'Y', ['control'], 'Ctrl+Y'),
        { type: 'separator' },
        editItem(messages.cut, 'X', ['control'], 'Ctrl+X'),
        process.platform === 'linux'
          ? { role: 'copy', label: messages.copy, accelerator: 'Ctrl+C' }
          : editItem(messages.copy, 'C', ['control'], 'Ctrl+C'),
        editItem(messages.paste, 'V', ['control'], 'Ctrl+V'),
        editItem(messages.delete, 'Delete', []),
        { type: 'separator' },
        editItem(messages.selectAll, 'A', ['control'], 'Ctrl+A'),
      ]
      const zoom = mainWindow.webContents.getZoomFactor()
      return new Promise<void>((resolve) => {
        Menu.buildFromTemplate(items).popup({ window, x: Math.round(x * zoom), y: Math.round(y * zoom), callback: resolve })
      })
    })
  }
  if (process.platform === 'win32') {
    ipcMain.on(DESKTOP_IPC.windowsAppearance, (event, color: unknown, symbolColor: unknown) => {
      if (mainWindow === undefined || event.sender !== mainWindow.webContents
        || event.senderFrame !== mainWindow.webContents.mainFrame) return
      if (!event.senderFrame.url.startsWith(`${SCHEME}://app/`)) return
      // Document lang starts as English before Host locale bootstrap; only localeChanged owns shell language.
      // Empty colors precede client stylesheet installation; only CSS color values cross IPC.
      const validColor = (value: unknown): value is string => typeof value === 'string'
        && /^(?:#[\da-f]{3,8}|rgba?\([\d.,%\s]+\))$/iu.test(value)
      if (validColor(color) && validColor(symbolColor)) mainWindow.setTitleBarOverlay({ color, symbolColor })
    })
  }

  const hideMainWindow = (window: BrowserWindow): void => {
    if (process.platform === 'darwin' && window.isFullScreen()) {
      // Hiding a fullscreen window leaves an empty black space; leave fullscreen first.
      window.once('leave-full-screen', () => { if (!window.isDestroyed()) window.hide() })
      window.setFullScreen(false)
    } else {
      window.hide()
    }
  }
  const pendingLinuxCloses = new WeakMap<BrowserWindow, symbol>()
  const linuxCloseAllowed = (businessClose: () => boolean): boolean =>
    quitting || shellInstallerOwnsQuit || sessionEnding || recovery.active || businessClose()
  const dismissLinuxWindow = (window: BrowserWindow, businessClose: () => boolean): void => {
    if (linuxCloseAllowed(businessClose) || window.isDestroyed()) return
    if (updateDialog.isOpen) { updateDialog.focus(); return }
    if (!desktopSettings.linuxTrayEnabled) { window.minimize(); return }
    if (pendingLinuxCloses.has(window)) return
    const request = Symbol()
    pendingLinuxCloses.set(window, request)
    void (async () => {
      if (tray === undefined && await hasLinuxTrayHost()) {
        if (pendingLinuxCloses.get(window) !== request) return
        if (!linuxCloseAllowed(businessClose) && !window.isDestroyed()) createDesktopTray()
      }
      const registered = tray !== undefined && await hasLinuxTrayItem()
      if (pendingLinuxCloses.get(window) !== request) return
      pendingLinuxCloses.delete(window)
      if (linuxCloseAllowed(businessClose) || window.isDestroyed()) return
      if (updateDialog.isOpen) { updateDialog.focus(); return }
      if (registered) window.hide()
      else window.minimize()
    })()
  }
  const bindLinuxClose = (window: BrowserWindow, businessClose: () => boolean): void => {
    window.on('close', (event) => {
      if (linuxCloseAllowed(businessClose)) return
      event.preventDefault()
      if (updateDialog.isOpen) { updateDialog.focus(); return }
      app.quit()
    })
    const caption = (event: Electron.IpcMainEvent, action: unknown): void => {
      if (linuxCloseAllowed(businessClose) || window.isDestroyed() || event.sender !== window.webContents
        || event.senderFrame !== window.webContents.mainFrame) return
      if (action === 'maximize' && window === mainWindow) {
        if (window.isMaximized()) window.unmaximize()
        else window.maximize()
        return
      }
      if (action === 'minimize') { window.minimize(); return }
      if (action === 'dismiss') dismissLinuxWindow(window, businessClose)
    }
    ipcMain.on(DESKTOP_IPC.linuxCaption, caption)
    window.once('closed', () => { ipcMain.removeListener(DESKTOP_IPC.linuxCaption, caption) })
  }
  const createMainWindow = (): BrowserWindow => {
    const window = createWindow(appPreload, false, true)
    mainWindow = window
    browserGuests.bind(window, (guest, name) => shortcuts.attachGuest(window, guest, name))
    shortcuts.attach(window)
    window.on('focus', automaticCheck)
    // Linux separates the caption button from compositor close requests.
    if (process.platform === 'linux') bindLinuxClose(window, () => false)
    else window.on('close', (event) => {
      if (quitting || shellInstallerOwnsQuit || sessionEnding) return
      event.preventDefault()
      if (updateDialog.isOpen) { updateDialog.focus(); return }
      const hide = (): void => {
        if (!quitting && !shellInstallerOwnsQuit && !sessionEnding && !window.isDestroyed()) hideMainWindow(window)
      }
      if (backgroundNotice === undefined) hide()
      else backgroundNotice.close(hide)
    })
    if (process.platform === 'win32') {
      // Shutdown, restart, and log-off must not wait on a confirmation. query-session-end is only a
      // question that another application can veto without any follow-up message, so it does not count.
      window.on('session-end', () => { sessionEnding = true })
    } else {
      // The macOS power-off notification arrives before the terminate request; a cancelled shutdown
      // leaves the process running, and user attention on the window shows the session continues.
      window.on('focus', () => { sessionEnding = false })
      window.on('show', () => { sessionEnding = false })
    }
    window.on('closed', () => {
      if (mainWindow !== window) return
      mainWindow = undefined
      void textures.reset().catch((error: unknown) => { console.error('Shared texture cleanup failed', error) })
    })
    window.webContents.on('console-message', (details) => {
      if (details.level !== 'error') return
      rendererConsole.push(`${details.sourceId}:${String(details.lineNumber)} ${details.message}`)
    })
    window.webContents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
      if (isMainFrame && code !== -3 && !quitting && !window.isDestroyed()) {
        reportFatal(new Error(`Desktop page failed to load: ${url} (${String(code)}: ${description})`), 'renderer')
      }
    })
    window.webContents.on('preload-error', (_event, _path, error) => {
      if (!quitting && !window.isDestroyed()) reportFatal(error, 'renderer')
    })
    // Only a committed cross-document navigation replaces the document; cancelled, intercepted, and same-document
    // navigations keep its textures.
    window.webContents.on('did-navigate', () => {
      void textures.reset().catch((error: unknown) => { console.error('Shared texture cleanup after navigation failed', error) })
    })
    window.webContents.on('render-process-gone', (_event, details) => {
      void textures.reset().catch((error: unknown) => { console.error('Shared texture cleanup failed', error) })
      navigation = undefined
      if (!quitting && !window.isDestroyed() && details.reason !== 'clean-exit') {
        reportFatal(new Error(`Desktop renderer exited: ${details.reason}`), 'renderer')
      }
    })
    return window
  }
  const enterWorkspace = async ({ activate = true }: { activate?: boolean } = {}): Promise<void> => {
    if (quitting) return
    const window = mainWindow ?? createMainWindow()
    await navigateMain(applicationUrl)
    if (isQuitting() || recovery.active || window.isDestroyed()) return
    if (process.platform === 'win32') window.setBackgroundColor(chromeFallbackFill())
    if (activate) window.show()
    else window.showInactive()
    const wasInWorkspace = enteredWorkspace
    enteredWorkspace = true
    if (!wasInWorkspace) refreshApplicationMenu()
    if (welcomeWindow !== undefined) {
      welcomeWindow.close()
      window.webContents.send(DESKTOP_IPC.enterWorkspace)
    }
    welcomeWindow = undefined
    if (raiseAfterUpdate) {
      raiseAfterUpdate = false
      window.moveTop()
      window.focus()
    }
    if (activate && development && process.env.DSH_DESKTOP_OPEN_DEVTOOLS !== '0') {
      window.webContents.openDevTools({ mode: 'detach' })
    }
  }
  const enterLocalAgent = async (activeHostId: UouoHostConnectionId | null): Promise<void> => {
    localAgentMode = true
    localAgentHostBaseline = activeHostId
    uouoWindows.closeOffice(false)
    await enterWorkspace()
  }
  const navigateRegisteredAgentHost = async (hostId: UouoHostConnectionId): Promise<void> => {
    let stage = 'account snapshot'
    try {
      const accountBackend = welcomeBackend?.account
      if (accountBackend === undefined) throw new Error('desktop welcome: account backend unavailable')
      const account = await accountBackend.getSnapshot()
      if (account.status !== 'signed-in' || account.activeTenantId === null) {
        throw new Error('desktop welcome: an active Uouo Work tenant is required')
      }
      stage = 'Host directory read'
      let directory = await accountBackend.getHostDirectory()
      if (!directory.hosts.some(host => host.id === hostId)) {
        throw new Error('desktop welcome: selected Host is not registered for this tenant')
      }
      if (directory.activeHostId !== hostId) {
        stage = 'Host selection'
        await accountBackend.selectHostConnection(hostId)
        stage = 'Host directory refresh'
        directory = await accountBackend.getHostDirectory()
        if (directory.activeHostId !== hostId) {
          throw new Error('desktop welcome: selected Host was not confirmed by the account')
        }
      }
      stage = 'Host endpoint validation'
      const selectedHost = directory.hosts.find(host => host.id === hostId)
      if (selectedHost === undefined) throw new Error('desktop welcome: selected Host is unavailable')
      const target = new URL(selectedHost.endpoint)
      const localHostOrigin = hostUrl === undefined ? null : new URL(hostUrl).origin
      const localTarget = target.origin === localHostOrigin
      if (['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) && !localTarget) {
        throw new Error('desktop welcome: a loopback Host can only be opened on its own Desktop')
      }
      if (localTarget) {
        await enterLocalAgent(directory.activeHostId)
        return
      }
      const allowedOrigins = new Set(directory.hosts.map(host => new URL(host.endpoint).origin))
      if (!allowedOrigins.has(target.origin)) throw new Error('desktop welcome: selected Host is not in the account registry')
      target.pathname = '/'
      target.search = ''
      target.hash = ''
      target.searchParams.set('dsh_client', '1')
      target.searchParams.set('dsh_surface', 'web')
      target.searchParams.set('tenant_id', account.activeTenantId)
      localAgentMode = false
      localAgentHostBaseline = null
      linkedHostOrigins.clear()
      for (const origin of allowedOrigins) linkedHostOrigins.add(origin)
      stage = 'account browser session sync'
      try {
        await uouoWindows.syncAccountSession(await accountBackend.getServiceOrigin())
      } catch (error) {
        console.warn('desktop: Uouo Work browser session could not be shared with the linked Host',
          error instanceof Error ? error.name : 'non-error rejection')
      }
      uouoWindows.closeOffice(false)
      const owner = mainWindow ?? createMainWindow()
      stage = 'remote Host navigation'
      await navigateMain(target.href)
      if (quitting || recovery.active || owner.isDestroyed()) return
      enteredWorkspace = true
      refreshApplicationMenu()
      if (welcomeWindow !== undefined && !welcomeWindow.isDestroyed()) welcomeWindow.close()
      welcomeWindow = undefined
      owner.show()
      owner.focus()
    } catch (error) {
      console.error('desktop: registered Agent Host could not be opened', {
        stage,
        errorName: error instanceof Error ? error.name : 'non-error rejection',
        errorCode: error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : undefined,
      })
      throw error
    }
  }
  const applyAgentTarget = async (target: Exclude<PendingAgentTarget, 'selected'>): Promise<void> => {
    const accountBackend = welcomeBackend?.account
    if (accountBackend === undefined) throw new Error('desktop welcome: account backend unavailable')
    if (target === 'local') {
      await enterLocalAgent(localAgentHostBaseline)
      return
    }
    if (target === 'cloud') {
      const account = await accountBackend.getSnapshot()
      if (account.status !== 'signed-in' || account.activeTenantId === null) {
        throw new Error('desktop welcome: an active Uouo Work tenant is required for the cloud Agent')
      }
      const cloud = resolveCloudAgentHost(await accountBackend.getHostDirectory())
      if (cloud === undefined) throw new Error('desktop welcome: no cloud Agent Host is registered for the active tenant')
      await navigateRegisteredAgentHost(cloud.id)
      return
    }
    await navigateRegisteredAgentHost(target.hostId)
  }
  const startAgentTargetLogin = async (target: PendingAgentTarget): Promise<void> => {
    const accountBackend = welcomeBackend?.account
    if (accountBackend === undefined) throw new Error('desktop welcome: account backend unavailable')
    if (target === 'local') localAgentMode = true
    else if (target !== 'selected') {
      localAgentMode = false
      localAgentHostBaseline = null
    }
    const account = await accountBackend.getSnapshot()
    returnToAgentAfterUouoLogin = true
    pendingAgentTargetAfterUouoLogin = target
    try {
      if (account.attempt?.phase === 'waiting') {
        if (uouoWindows.focusAuthorization()) return
        agentLoginAttemptAfterUouoLogin = undefined
        await accountBackend.cancelLogin(account.attempt.id)
        uouoLoginUrls.delete(account.attempt.id)
      }
      await startUouoSignIn(undefined, true)
    } catch (error) {
      returnToAgentAfterUouoLogin = false
      pendingAgentTargetAfterUouoLogin = undefined
      agentLoginAttemptAfterUouoLogin = undefined
      throw error
    }
  }
  const openLocalAgent = async (): Promise<void> => {
    await startAgentTargetLogin('local')
  }
  const openCloudAgent = async (): Promise<void> => {
    await startAgentTargetLogin('cloud')
  }
  const openRegisteredAgentHost = async (hostId: UouoHostConnectionId): Promise<void> => {
    await startAgentTargetLogin({ hostId })
  }
  const openSelectedAgentTarget = async (): Promise<void> => {
    const accountBackend = welcomeBackend?.account
    if (accountBackend === undefined) { await openLocalAgent(); return }
    const account = await accountBackend.getSnapshot()
    if (account.status !== 'signed-in' || account.activeTenantId === null) { await openLocalAgent(); return }
    if (localAgentMode) {
      await enterLocalAgent(localAgentHostBaseline)
      return
    }
    const directory = await accountBackend.getHostDirectory()
    const target = resolveDesktopAgentTarget(directory, {
      enabled: localAgentMode,
    })
    if (target.kind === 'local') await enterLocalAgent(directory.activeHostId)
    else await navigateRegisteredAgentHost(target.host.id)
  }
  resumeAgentAfterUouoLogin = async () => {
    if (!returnToAgentAfterUouoLogin || welcomeBackend === undefined) return
    const account = await welcomeBackend.account.getSnapshot()
    if (account.status !== 'signed-in' || account.attempt !== null) return
    const pendingTarget = pendingAgentTargetAfterUouoLogin ?? 'selected'
    uouoWindows.closeOffice(false)
    if (pendingTarget === 'selected') await openSelectedAgentTarget()
    else await applyAgentTarget(pendingTarget)
    returnToAgentAfterUouoLogin = false
    pendingAgentTargetAfterUouoLogin = undefined
    agentLoginAttemptAfterUouoLogin = undefined
  }
  let openingWelcome: Promise<void> | undefined
  showWelcome = (): Promise<void> => {
    if (quitting) return Promise.resolve()
    if (welcomeWindow !== undefined && !welcomeWindow.isDestroyed()) {
      if (!welcomeWindow.isVisible()) void track('auth_page_view', {})
      welcomeWindow.show()
      welcomeWindow.focus()
      return Promise.resolve()
    }
    openingWelcome ??= (async () => {
      const workspaceWasEnteredBeforeOpen = enteredWorkspace
      welcomeWindow = await openWelcomeWindow(locale, {
        analytics: track,
        analyticsEnabled: readAnalyticsPolicy,
        takeNotice: () => {
          const notice = pendingWelcomeNotice
          pendingWelcomeNotice = undefined
          return Promise.resolve(notice)
        },
        startSignIn: async () => {
          return startUouoSignIn()
        },
        getAccountState: async () => {
          if (welcomeBackend === undefined) throw new Error('desktop welcome: backend unavailable')
          return welcomeBackend.account.getSnapshot()
        },
        getHostDirectory: async () => {
          if (welcomeBackend === undefined) throw new Error('desktop welcome: backend unavailable')
          return welcomeBackend.account.getHostDirectory()
        },
        getLocalAgentTarget: async () => ({ enabled: localAgentMode, activeHostId: localAgentHostBaseline }),
        openLocalAgent,
        openCloudAgent,
        openAgentHost: openRegisteredAgentHost,
        cancelSignIn: async (id) => {
          if (welcomeBackend === undefined) throw new Error('desktop welcome: backend unavailable')
          const state = await welcomeBackend.account.cancelLogin(id)
          uouoLoginUrls.delete(id)
          if (agentLoginAttemptAfterUouoLogin === id) {
            returnToAgentAfterUouoLogin = false
            pendingAgentTargetAfterUouoLogin = undefined
            agentLoginAttemptAfterUouoLogin = undefined
          }
          uouoWindows.closeAuthorization()
          return state
        },
        copySignInLink: async (id) => {
          const state = await welcomeBackend?.account.getSnapshot()
          const authorizeUrl = uouoLoginUrls.get(id)
          if (state?.attempt?.id !== id || state.attempt.phase !== 'waiting' || authorizeUrl === undefined) {
            throw new Error('desktop welcome: login link is unavailable')
          }
          const url = new URL(authorizeUrl)
          url.searchParams.set('theme', nativeTheme.shouldUseDarkColors ? 'dark' : 'light')
          await clipboard.writeText(url.href)
        },
        saveApiKey: async (apiKey) => {
          if (backend.host === undefined || welcomeBackend === undefined) return { ok: false }
          const saved = await welcomeBackend.save(apiKey)
          return saved
        },
        skip: () => Promise.resolve(),
      })
      const window = welcomeWindow
      if (process.platform === 'linux') bindLinuxClose(window, () => enteredWorkspace)
      window.once('closed', () => {
        void welcomeBackend?.account.getSnapshot().then((state) => {
          if (state.attempt !== null && !enteredWorkspace) {
            if (agentLoginAttemptAfterUouoLogin === state.attempt.id) {
              returnToAgentAfterUouoLogin = false
              pendingAgentTargetAfterUouoLogin = undefined
              agentLoginAttemptAfterUouoLogin = undefined
            }
            uouoWindows.closeAuthorization()
            uouoLoginUrls.delete(state.attempt.id)
            return welcomeBackend?.account.cancelLogin(state.attempt.id)
          }
          return undefined
        }).catch(() => undefined)
      })
      window.once('closed', () => {
        if (welcomeWindow === window) welcomeWindow = undefined
        if (recovery.active || (process.platform === 'linux' && (quitting || shellInstallerOwnsQuit || sessionEnding))) return
        if (enteredWorkspace) {
          if (!quitting && !shellInstallerOwnsQuit && !sessionEnding && mainWindow !== undefined && !mainWindow.isDestroyed()) {
            mainWindow.show()
            mainWindow.focus()
          }
          return
        }
        // Nothing runs before the workspace opens. macOS keeps the Dock convention and drops the
        // unused main window so the next activation rebuilds the welcome; elsewhere the close quits.
        if (process.platform === 'darwin') mainWindow?.destroy()
        else app.quit()
      })
      if (isQuitting() || recovery.active || (!workspaceWasEnteredBeforeOpen && enteredWorkspace)) window.close()
      else mainWindow?.hide()
    })().finally(() => { openingWelcome = undefined })
    return openingWelcome
  }
  let signOutCleanup: Promise<void> | undefined
  let pendingSignOutOrigin: string | undefined
  let pendingSignOutEmail: string | undefined
  const completeUnifiedSignOut = (origin?: string, email?: string): Promise<void> => {
    if (origin !== undefined) pendingSignOutOrigin = origin
    if (email !== undefined) pendingSignOutEmail = email
    signOutCleanup ??= (async () => {
      enteredWorkspace = false
      localAgentMode = false
      localAgentHostBaseline = null
      returnToAgentAfterUouoLogin = false
      pendingAgentTargetAfterUouoLogin = undefined
      agentLoginAttemptAfterUouoLogin = undefined
      const linkedOrigins = [...linkedHostOrigins]
      linkedHostOrigins.clear()
      if (welcomeWindow !== undefined && !welcomeWindow.isDestroyed()) welcomeWindow.hide()
      if (mainWindow !== undefined && !mainWindow.isDestroyed()) mainWindow.hide()
      uouoWindows.closeAuthorization()
      uouoWindows.closeOffice(false)
      const loginOrigin = pendingSignOutOrigin ?? lastKnownUouoOrigin
      const loginEmail = pendingSignOutEmail ?? lastKnownUouoEmail
      if (loginOrigin !== undefined || linkedOrigins.length > 0) {
        try {
          if (loginOrigin !== undefined) await uouoWindows.clearAccountStorage(loginOrigin)
          await uouoWindows.clearDefaultSessionOrigins(linkedOrigins)
        } catch (error) {
          console.error('desktop Uouo sign-out browser storage cleanup failed',
            error instanceof Error ? error.name : 'non-error rejection')
          if (quitting) return
          const owner = mainWindow === undefined || mainWindow.isDestroyed() ? createMainWindow() : mainWindow
          try {
            await navigateMain(applicationUrl)
            owner.show()
            owner.focus()
            await ordinaryMessageBox({ type: 'error', title: locale.messages.uouoworkSignOutCleanupFailedTitle,
              message: locale.messages.uouoworkSignOutCleanupFailed }, owner)
          } catch (noticeError) {
            if (!owner.isDestroyed()) { owner.show(); owner.focus() }
            console.error('desktop Uouo sign-out cleanup notice failed',
              noticeError instanceof Error ? noticeError.name : 'non-error rejection')
          }
          return
        }
      }
      uouoLoginUrls.clear()
      refreshApplicationMenu()
      if (quitting) return
      if (loginOrigin === undefined) {
        await showWelcome()
        return
      }
      const owner = mainWindow === undefined || mainWindow.isDestroyed() ? createMainWindow() : mainWindow
      try {
        await navigateMain(applicationUrl)
        await uouoWindows.openLoginPage(owner, loginOrigin, loginEmail)
      }
      catch (error) {
        owner.show()
        owner.focus()
        console.error('desktop Uouo login view failed to load', error instanceof Error ? error.name : 'non-error rejection')
        try {
          await ordinaryMessageBox({ type: 'error', title: locale.messages.uouoworkLoginPageFailedTitle,
            message: locale.messages.uouoworkLoginPageFailed }, owner)
        } catch (noticeError) {
          console.error('desktop Uouo login failure notice could not be shown',
            noticeError instanceof Error ? noticeError.name : 'non-error rejection')
        }
      }
    })().finally(() => {
      signOutCleanup = undefined
      pendingSignOutOrigin = undefined
      pendingSignOutEmail = undefined
      lastKnownUouoOrigin = undefined
      lastKnownUouoEmail = undefined
    })
    return signOutCleanup
  }
  const logoutUouowork = async (): Promise<void> => {
    if (welcomeBackend === undefined) throw new Error('desktop Uouo account is unavailable')
    const account = welcomeBackend.account
    const snapshot = await account.getSnapshot()
    const origin = await account.getServiceOrigin()
    const email = snapshot.status === 'signed-in' ? snapshot.user?.email : undefined
    pendingSignOutOrigin = origin
    pendingSignOutEmail = email
    uouoWindows.closeOffice(false)
    mainWindow?.hide()
    await uouoWindows.logoutBrowserSession(origin)
    await account.logout()
    await completeUnifiedSignOut(origin, email)
  }
  ipcMain.handle(DESKTOP_IPC.uouoworkLogout, async (event) => {
    assertProductSender(event)
    await logoutUouowork()
  })
  ipcMain.handle(DESKTOP_IPC.hostUouoworkLogout, async (event) => {
    await assertLinkedHostSender(event)
    await logoutUouowork()
  })
  ipcMain.handle(DESKTOP_IPC.hostUouoworkOfficeOpen, async (event, action: unknown) => {
    await assertLinkedHostSender(event)
    if (!isUouoOfficeAction(action)) throw new Error('desktop Uouo action: invalid destination')
    await openOfficeMode('messages', action)
  })
  const startUouoSignIn = async (tenantId?: UouoTenantId, returnToAgentOnClose = false) => {
    if (welcomeBackend === undefined) throw new Error('desktop welcome: backend unavailable')
    const account = welcomeBackend.account
    const snapshot = await account.getSnapshot()
    const request = snapshot.status === 'signed-in' && snapshot.activeTenantId !== null
      ? await account.startHostLinkReauthentication(tenantId ?? snapshot.activeTenantId)
      : await account.startLogin(tenantId)
    if (returnToAgentOnClose) agentLoginAttemptAfterUouoLogin = request.attemptId
    const origin = new URL(request.authorizeUrl).origin
    try {
      const loginUrl = createUouoLoginUrl(request.authorizeUrl, origin)
      uouoLoginUrls.set(request.attemptId, loginUrl)
      if (hostUrl === undefined) throw new Error('desktop welcome: Host is unavailable')
      await uouoWindows.openAuthorizationInSystemBrowser(request.authorizeUrl, request.redirectUri, origin,
        `http://127.0.0.1:${String(DESKTOP_UOUO_CALLBACK_PORT)}`)
    } catch (error) {
      await account.cancelLogin(request.attemptId).catch(() => undefined)
      uouoLoginUrls.delete(request.attemptId)
      throw error
    }
    return account.getSnapshot()
  }
  const openOfficeMode = async (page: UouoWorkPage = 'messages', action?: DesktopUouoOfficeAction): Promise<void> => {
    if (welcomeBackend === undefined) {
      await showWelcome()
      return
    }
    const account = await welcomeBackend.account.getSnapshot()
    if (account.status !== 'signed-in') { await showWelcome(); return }
    const owner = mainWindow ?? createMainWindow()
    let handoff: UouoOfficeSessionHandoff
    try {
      handoff = await welcomeBackend.account.createOfficeSessionHandoff()
    } catch (error) {
      console.error('desktop Office: Uouo Work sign-in handoff failed', error instanceof Error ? error.name : 'non-error rejection')
      const isChinese = locale.id === 'zh-CN'
      await dialog.showMessageBox(owner, {
        type: 'warning',
        title: isChinese ? '无法打开办公模式' : 'Could not open Office mode',
        message: isChinese
          ? '无法同步 Uouo Work 登录状态。请返回 Agent 模式重新登录后重试。'
          : 'Could not sync your Uouo Work sign-in. Return to Agent mode, sign in again, and retry.',
        buttons: [isChinese ? '确定' : 'OK'],
      })
      return
    }
    await uouoWindows.openOffice(owner, await welcomeBackend.account.getServiceOrigin(), account.activeTenantId, handoff, page, action)
  }
  retryUouoOffice = () => {
    void openOfficeMode().catch((error: unknown) => {
      console.error('desktop Uouo Office retry failed', error instanceof Error ? error.name : 'non-error rejection')
    })
  }
  toggleUouoOffice = async () => {
    if (uouoWindows.isOfficeOpen()) uouoWindows.closeOffice(true)
    else await openOfficeMode()
  }
  const keepLocalAgentSelectionAfterTenantSwitch = async (): Promise<void> => {
    if (!localAgentMode || welcomeBackend === undefined) return
    const account = await welcomeBackend.account.getSnapshot()
    if (account.status !== 'signed-in' || account.activeTenantId === null) return
    const directory = await welcomeBackend.account.getHostDirectory()
    if (localAgentMode) localAgentHostBaseline = directory.activeHostId
  }
  handleUouoModeAction = async (action) => {
    if (action.mode === 'agent') {
      if (welcomeBackend === undefined) {
        uouoWindows.closeOffice(true)
        await showWelcome()
        return
      }
      const snapshot = await welcomeBackend.account.getSnapshot()
      if (snapshot.status !== 'signed-in') {
        try {
          if (snapshot.attempt?.phase === 'waiting') {
            returnToAgentAfterUouoLogin = true
            pendingAgentTargetAfterUouoLogin = localAgentMode ? 'local' : 'selected'
            if (uouoWindows.focusAuthorization()) return
            agentLoginAttemptAfterUouoLogin = undefined
            await welcomeBackend.account.cancelLogin(snapshot.attempt.id)
            uouoLoginUrls.delete(snapshot.attempt.id)
          }
          returnToAgentAfterUouoLogin = true
          pendingAgentTargetAfterUouoLogin = localAgentMode ? 'local' : 'selected'
          await startUouoSignIn(action.tenantId === undefined ? undefined : brandString<UouoTenantId>(action.tenantId), true)
        } catch (error) {
          returnToAgentAfterUouoLogin = false
          pendingAgentTargetAfterUouoLogin = undefined
          agentLoginAttemptAfterUouoLogin = undefined
          console.error('desktop Uouo Agent sign-in failed', error instanceof Error ? error.name : 'non-error rejection')
          const owner = mainWindow
          if (owner !== undefined && !owner.isDestroyed()) {
            await ordinaryMessageBox({ type: 'error', title: locale.messages.uouoworkLoginPageFailedTitle,
              message: locale.messages.uouoworkLoginPageFailed }, owner)
          }
        }
        return
      }
      uouoWindows.closeOffice(true)
      if (action.tenantId !== undefined) {
        await welcomeBackend.account.switchTenant(brandString<UouoTenantId>(action.tenantId))
        await keepLocalAgentSelectionAfterTenantSwitch()
      }
      await openSelectedAgentTarget()
      return
    }
    if (action.mode === 'tenant') {
      if (welcomeBackend === undefined) throw new Error('desktop Uouo account is unavailable')
      await welcomeBackend.account.switchTenant(brandString<UouoTenantId>(action.tenantId))
      await keepLocalAgentSelectionAfterTenantSwitch()
      return
    }
    await logoutUouowork()
  }
  const openInitialWindow = async (): Promise<void> => {
    if (quitting || recovery.active) return
    const state = await readWelcomeState()
    if (isQuitting() || backend.state.phase !== 'ready') return
    nativeTheme.themeSource = state.themePreference
    locale = resolveDesktopStartupLocale(state.localePreference, systemLanguages)
    writeDesktopLocaleCache(app.getPath('userData'), locale.id)
    windowsLanguage = locale.id
    refreshApplicationMenu()
    if (enteredWorkspace) return
    // Desktop Agent placement is selected after Uouo Work state is available.
    raiseAfterUpdate = false
    await showWelcome()
  }
  if (process.platform === 'linux' && app.isPackaged && process.env.APPIMAGE) {
    appImageWork = appImageWork.then(async () => {
      if (process.env.APPIMAGE) await installLinuxAppImageEntry(appImageDataHome(), process.env.APPIMAGE, process.resourcesPath)
    }).catch((error: unknown) => {
      console.warn('Could not register the Linux AppImage desktop entry. Check desktop-file-utils (update-desktop-database) and XDG data directory permissions.', error)
    })
    await appImageWork
  } else if (app.isPackaged || process.env.DSH_DESKTOP_DEV_APP === '1') app.setAsDefaultProtocolClient('dsh')

  focusPrimaryWindow = (secondLaunch = false) => {
    if (quitting) return
    if (isMandatory()) {
      if (mainWindow) pendingLinuxCloses.delete(mainWindow)
      mandatoryUI?.focus()
      return
    }
    if (uouoWindows.focusOffice()) return
    const window = welcomeWindow ?? mainWindow
    if (window === undefined || window.isDestroyed()) {
      try { createMainWindow() } catch (error) { reportFatal(error, 'main'); return }
      void (backend.state.phase === 'ready' ? openInitialWindow() : navigateMain(applicationUrl)).catch((error: unknown) => { reportFatal(error, 'main') })
      return
    }
    // Startup and sign-out select the visible window before activation may reveal the workspace.
    if (window === mainWindow && !enteredWorkspace) return
    pendingLinuxCloses.delete(window)
    if (window.isMinimized()) window.restore()
    else if (secondLaunch && process.platform === 'linux' && app.commandLine.getSwitchValue('ozone-platform') === 'wayland'
      && window.isVisible() && !window.isFocused()) {
      // On Ubuntu Wayland, Electron 44.11.5 reports "wayland" here even without an explicit platform flag.
      // A compositor-minimized Wayland surface can still report isMinimized() === false.
      window.hide()
    }
    window.show()
    window.focus()
  }

  const dispatchDeepLink = (value: string): void => {
    const action = parseUouoModeLink(value)
    if (action !== undefined) {
      void handleUouoModeAction(action).catch((error: unknown) => { console.error('desktop Uouo mode action failed', error) })
      return
    }
    if (value === 'dsh://open' || value === 'dsh://open/') {
      focusPrimaryWindow()
      if (returnToAgentAfterUouoLogin) {
        void resumeAgentAfterUouoLogin().catch(async (error: unknown) => {
          console.error('desktop Uouo Agent sign-in could not open the selected Host',
            error instanceof Error ? error.name : 'non-error rejection')
          const owner = mainWindow
          if (owner !== undefined && !owner.isDestroyed()) {
            await ordinaryMessageBox({ type: 'error', title: locale.messages.welcomeAgentTargetOpenFailedTitle,
              message: locale.messages.welcomeAgentTargetsFailed }, owner)
          }
        })
      }
    }
  }
  routeDesktopDeepLink = dispatchDeepLink

  app.on('activate', (_event, hasVisibleWindows) => {
    if (!hasVisibleWindows) focusPrimaryWindow()
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
  if (process.platform !== 'win32') powerMonitor.on('shutdown', () => { sessionEnding = true })
  const disposeUouoWindows = (): Promise<void> => {
    uouoWindows.dispose()
    return Promise.resolve()
  }
  const finishQuit = (): void => {
    quitting = true
    shuttingDown = true
    updateJournal?.action('quit-requested')
    quitConfirmation.dispose()
    backgroundNotice?.dispose()
    tray?.dispose()
    stopAccount?.()
    if (welcomeWindow !== undefined && !welcomeWindow.isDestroyed()) welcomeWindow.hide()
    if (mainWindow !== undefined && !mainWindow.isDestroyed()) mainWindow.hide()
    updateSchedule.dispose()
    updateDialog.dispose()
    mandatoryUI?.dispose()
    void Promise.all([stopOperationReports(), Promise.resolve(mandatoryPolicy?.dispose()).then(() => policyAuth?.dispose()),
      backend.close().then(async () => { await operationJournal?.drain(500) }, async (error: unknown) => {
        await operationJournal?.drain(500)
        throw error
      }),
      disposeUouoWindows(),
      disposeFileDrag(),
    ].map(cleanup => cleanup.catch((error: unknown) => { console.error(error) })))
      .then(() => { app.quit() })
  }
  app.on('before-quit', (event) => {
    if (shellInstallerOwnsQuit) {
      shuttingDown = true
      quitConfirmation.dispose()
      backgroundNotice?.dispose()
      updateJournal?.action('quit-requested')
      tray?.dispose()
      updateDialog.dispose()
      mandatoryUI?.dispose()
      uouoWindows.dispose()
      return
    }
    if (quitting) return
    event.preventDefault()
    if (skipQuitConfirmation || sessionEnding) { finishQuit(); return }
    void quitConfirmation.confirm().then((approved) => {
      if (quitting || shellInstallerOwnsQuit) return
      if (approved) { finishQuit(); return }
      // Keep a live Linux welcome window hidden or minimized when a tray quit is cancelled.
      if (process.platform === 'linux' && welcomeWindow !== undefined && !welcomeWindow.isDestroyed()) return
      if (!enteredWorkspace && !recovery.active) void showWelcome().catch((error: unknown) => { reportFatal(error, 'main') })
    }).catch((error: unknown) => { console.error(error); if (!quitting && !shellInstallerOwnsQuit) finishQuit() })
  })

  mainWindow = createMainWindow()
  if (typeof manifest !== 'object' || manifest === null) throw new Error('desktop policy: invalid application manifest')
  const developmentPolicy = app.isPackaged ? undefined : process.env.DSH_DESKTOP_MANDATORY_UPDATE_CONFIG
  const policyInput: unknown = app.isPackaged
    ? ('dshMandatoryUpdatePolicy' in manifest ? manifest.dshMandatoryUpdatePolicy : undefined)
    : developmentPolicy === undefined ? undefined : JSON.parse(developmentPolicy) as unknown
  const policyConfig = resolveDesktopPolicyConfig(policyInput, !app.isPackaged)
  if (policyConfig !== undefined) {
    if (policyConfig.authentication === 'feishu-test') {
      policyAuth = new DesktopPolicyTestAuth(policyConfig.origin, policyConfig.allowedAuthOrigins, locale,
        () => mandatoryUI?.confirmationWindow ?? currentDialogWindow(),
        (event) => { console.info(`desktop policy authentication: ${event}`); updateJournal?.action(`policy-login-${event}`) })
    }
    if ((process.platform !== 'win32' && process.platform !== 'darwin' && process.platform !== 'linux') || (process.arch !== 'x64' && process.arch !== 'arm64')) throw new Error('desktop policy: unsupported platform')
    let wasBlocking = false
    mandatoryPolicy = new DesktopMandatoryUpdatePolicy(policyConfig, {
      platform: process.platform, arch: process.arch,
      get channel() { return updates.selectedChannel },
      bundledDshVersion: readBundledDshVersion(),
    }, (state) => {
      if (state.error !== 'authentication-required') policyAuthenticationQueued = false
      if (state.blocking) {
        for (const controller of ordinaryDialogs) controller.abort()
        uouoWindows.closeAuthorization()
        uouoWindows.closeOffice(false)
        if (!wasBlocking) updateDialog.cancel()
      }
      mandatoryUI?.sync()
      if (state.blocking && !wasBlocking) void updateSchedule.check(false, true).catch((error: unknown) => { console.error(error) })
      if (state.blocking !== wasBlocking) {
        wasBlocking = state.blocking
        refreshApplicationMenu()
      }
    }, policyAuth?.request, () => desktopClientMetadata(locale.id))
    const policy = mandatoryPolicy
    mandatoryUI = new DesktopMandatoryUpdateWindow({
      overlays: updateOverlays,
      preload: fileURLToPath(new URL('./preload-mandatory.cjs', import.meta.url)), locale,
      allowedPageOrigins: policyConfig.allowedPageOrigins, parent: () => mainWindow,
      policy: () => policy.state, update: () => updates.state,
      refresh: async () => {
        if (channelState?.error !== undefined) await showConfigurationError()
        if (channelState?.error === undefined) await Promise.all([checkPolicyManually(), updateSchedule.check(true)])
      },
      download: downloadUpdate, install: version => updates.install(version),
    })
    void mandatoryPolicy.check('launch').then((state) => {
      if (app.isPackaged && state.error === 'authentication-required' && !isQuitting()) queuePolicyAuthentication()
    }).catch((error: unknown) => { console.error(error) })
  }
  automaticCheck()
  await reconcileBackend().catch(() => undefined)
  const initialDeepLinks = new Set([
    ...pendingDesktopDeepLinks.splice(0),
    ...process.argv.filter(argument => argument.startsWith('dsh://')),
  ])
  for (const deepLink of initialDeepLinks) dispatchDeepLink(deepLink)
  // Window lifecycle callbacks run while backend startup is pending.
  if (isQuitting()) return
  const window = currentMainWindow()
  if (window !== undefined && development && process.env.DSH_DESKTOP_OPEN_DEVTOOLS !== '0') {
    window.webContents.openDevTools({ mode: 'detach' })
  }
  publishUpdate(updateState)
}

const launchIdentity = process.platform === 'linux' && app.isPackaged && process.env.APPIMAGE
  ? { appImagePath: process.env.APPIMAGE, appVersion: app.getVersion() } : undefined
const ownsDesktopInstance = claimDesktopSingleInstance(app, (commandLine, data) => {
  const deepLink = commandLine.find(argument => argument.startsWith('dsh://'))
  if (deepLink !== undefined) {
    routeDesktopDeepLink(deepLink)
    return
  }
  if (!launchIdentity || !data || !canMoveImage()) {
    focusPrimaryWindow(true)
    return
  }
  appImageWork = appImageWork.then(async () => {
    await adoptMovedAppImage(appImageDataHome(), launchIdentity.appVersion, data, process.env)
  }).catch((error: unknown) => {
    console.warn('Could not update the moved AppImage path.', error)
  })
  void appImageWork.then(() => { focusPrimaryWindow(true) })
}, launchIdentity)

if (ownsDesktopInstance) void app.whenReady().then(main).catch(async (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  console.error(error)
  const diagnosticFile = process.env.DSH_DESKTOP_DIAGNOSTIC_FILE
  if (diagnosticFile !== undefined) {
    await writeFile(diagnosticFile, `${error instanceof Error ? error.stack ?? message : message}\n`).catch(() => undefined)
  }
  reportFatal(error, 'main')
}).catch(async (error: unknown) => {
  console.error(error)
  shuttingDown = true
  await stopOperationReports()
  app.exit(1)
})
