import { describe, expect, it, vi } from 'vitest'
import { buildPlatformLogoutUrl, tryDesktopUouoLogout } from '../src/client/logout-handoff.ts'

describe('Uouo Work browser logout handoff', () => {
  it('navigates to Uouo Work login with the logout signal', () => {
    expect(buildPlatformLogoutUrl('https://dev.uouo.work:5174')).toBe(
      'https://dev.uouo.work:5174/login?dsh_logout=1',
    )
  })

  it('preserves the signed-in email for the Uouo Work login page', () => {
    const url = new URL(buildPlatformLogoutUrl('https://dev.uouo.work:5174', 'u1+test@uouo.work'))

    expect(url.pathname).toBe('/login')
    expect(url.searchParams.get('dsh_logout')).toBe('1')
    expect(url.searchParams.get('email')).toBe('u1+test@uouo.work')
  })

  it('delegates a linked Desktop Host sign-out to the app instead of starting the browser handoff', async () => {
    const logout = vi.fn(async () => {})

    await expect(tryDesktopUouoLogout(undefined, { logout })).resolves.toBe(true)
    expect(logout).toHaveBeenCalledOnce()
  })

  it('leaves browser sign-out to the web handoff when no Desktop bridge is present', async () => {
    await expect(tryDesktopUouoLogout(undefined, undefined)).resolves.toBe(false)
  })
})
