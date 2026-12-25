/** Build the Uouo Work URL that runs its own Matrix and local-session logout.
 * @param origin - validated Uouo Work origin.
 * @param email - current account email to prefill after sign-out.
 * @returns Uouo Work login URL carrying the logout handoff.
 */
export function buildPlatformLogoutUrl(origin: string, email?: string): string {
  const url = new URL('/login', origin)
  url.searchParams.set('dsh_logout', '1')
  const previousEmail = email?.trim()
  if (previousEmail !== undefined && previousEmail !== '' && previousEmail.length <= 320) {
    url.searchParams.set('email', previousEmail)
  }
  return url.href
}

/** A Desktop sign-out operation exposed to a product document. */
export interface DesktopUouoLogoutBridge {
  /** Revoke the Desktop account session and show the embedded Uouo Work login page. */
  logout(): Promise<void>
}

/** Use the native sign-out path when this renderer belongs to Desktop.
 * @param applicationBridge - Desktop bridge exposed to the app-owned document.
 * @param linkedHostBridge - Desktop bridge exposed to a registered remote Host document.
 * @returns whether a Desktop bridge handled sign-out.
 */
export async function tryDesktopUouoLogout(applicationBridge: DesktopUouoLogoutBridge | undefined,
  linkedHostBridge: DesktopUouoLogoutBridge | undefined): Promise<boolean> {
  const bridge = applicationBridge ?? linkedHostBridge
  if (bridge === undefined) return false
  await bridge.logout()
  return true
}
