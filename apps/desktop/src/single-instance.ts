/** Electron single-instance ownership before any Desktop profile lifecycle begins. */

/** Minimal Electron application operations needed for instance ownership. */
export interface DesktopSingleInstanceApplication {
  requestSingleInstanceLock(data?: Record<string, string>): boolean
  quit(): void
  on(event: 'second-instance', listener: (event: unknown, argv: string[], cwd: string, data: unknown) => void): unknown
}

/**
 * Claim the process-lifetime Desktop lock and route later launches to the owner.
 * @param application - Electron application singleton.
 * @param routeLaunch - route a later launch's command line (deep links) or focus the owner when idle.
 * @param launch - Optional AppImage identity forwarded to the owner.
 * @returns true only in the process that may access the Desktop profile.
 */
export function claimDesktopSingleInstance(
  application: DesktopSingleInstanceApplication,
  routeLaunch: (commandLine: readonly string[], data: unknown) => void,
  launch?: Record<string, string>,
): boolean {
  if (!(launch ? application.requestSingleInstanceLock(launch) : application.requestSingleInstanceLock())) {
    application.quit()
    return false
  }
  application.on('second-instance', (_event, commandLine, _cwd, data) => { routeLaunch(commandLine, data) })
  return true
}
