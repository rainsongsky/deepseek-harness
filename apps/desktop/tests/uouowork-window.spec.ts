import { afterEach, expect, it, vi } from 'vitest'

const browser = vi.hoisted(() => ({
  fetch: vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(),
  windows: [] as Array<{ close: () => void }>,
  loadedUrls: [] as string[],
  partitionCookieList: vi.fn(async () => [] as Array<Record<string, unknown>>),
  setDefaultCookie: vi.fn(async (_details: Record<string, unknown>) => {}),
  clearDefaultStorageData: vi.fn(async (_details: Record<string, unknown>) => {}),
  flushDefaultStorageData: vi.fn(),
}))

vi.mock('electron', () => ({
  BrowserWindow: class {
    private closedListener: (() => void) | undefined
    private destroyed = false
    contentView = { addChildView: vi.fn(), removeChildView: vi.fn() }
    webContents = { setWindowOpenHandler: vi.fn(), on: vi.fn() }
    getContentBounds = vi.fn(() => ({ width: 800, height: 600 }))
    on = vi.fn()
    removeListener = vi.fn()
    constructor(_options: unknown) { browser.windows.push(this) }
    once(event: string, callback: () => void) {
      if (event === 'closed') this.closedListener = callback
      return this
    }
    loadURL = vi.fn(async (url: string) => { browser.loadedUrls.push(url) })
    show = vi.fn()
    focus = vi.fn()
    close() {
      if (this.destroyed) return
      this.destroyed = true
      this.closedListener?.()
    }
    isDestroyed() { return this.destroyed }
  },
  WebContentsView: class {
    webContents = {
      setWindowOpenHandler: vi.fn(), on: vi.fn(), isDestroyed: vi.fn(() => false), close: vi.fn(), focus: vi.fn(),
      loadURL: vi.fn(async (url: string) => { browser.loadedUrls.push(url) }),
    }
    setBounds = vi.fn()
    setVisible = vi.fn()
  },
  session: {
    fromPartition: vi.fn(() => ({ fetch: browser.fetch,
      cookies: { get: browser.partitionCookieList },
      setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn() })),
    defaultSession: {
      cookies: { set: browser.setDefaultCookie },
      clearStorageData: browser.clearDefaultStorageData,
      flushStorageData: browser.flushDefaultStorageData,
    },
  },
  shell: { openExternal: vi.fn(async () => {}) },
}))

import { DesktopUouoWorkWindows } from '../src/uouowork-window.ts'

afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  browser.windows.length = 0
  browser.loadedUrls.length = 0
  browser.partitionCookieList.mockResolvedValue([])
})

it('shares the signed-in Uouo Work browser session with the main window', async () => {
  browser.partitionCookieList.mockResolvedValueOnce([{
    name: 'session', value: 'token', domain: 'dev.uouo.work', path: '/', secure: true, httpOnly: true,
    sameSite: 'lax', expirationDate: 1_900_000_000,
  }])
  const windows = new DesktopUouoWorkWindows(() => {})

  await windows.syncAccountSession('https://dev.uouo.work')

  expect(browser.partitionCookieList).toHaveBeenCalledWith({ url: 'https://dev.uouo.work' })
  expect(browser.setDefaultCookie).toHaveBeenCalledExactlyOnceWith({
    url: 'https://dev.uouo.work', name: 'session', value: 'token', path: '/', secure: true, httpOnly: true,
    sameSite: 'lax', expirationDate: 1_900_000_000,
  })
  expect(browser.flushDefaultStorageData).toHaveBeenCalledOnce()
})

it('clears linked Host and Uouo Work session data from the main window on sign-out', async () => {
  const windows = new DesktopUouoWorkWindows(() => {})

  await windows.clearDefaultSessionOrigins(['https://dev.uouo.work', 'https://cloud.example.test', 'https://cloud.example.test'])

  expect(browser.clearDefaultStorageData).toHaveBeenCalledTimes(2)
  expect(browser.clearDefaultStorageData).toHaveBeenCalledWith(expect.objectContaining({ origin: 'https://dev.uouo.work' }))
  expect(browser.clearDefaultStorageData).toHaveBeenCalledWith(expect.objectContaining({ origin: 'https://cloud.example.test' }))
  expect(browser.flushDefaultStorageData).toHaveBeenCalledOnce()
})

it('prefills the previous account email in the Desktop login view', async () => {
  const { BrowserWindow } = await import('electron')
  const owner = new BrowserWindow({ width: 800, height: 600 })
  const windows = new DesktopUouoWorkWindows(() => {})

  await windows.openLoginPage(owner, 'https://dev.uouo.work', 'u1+test@uouo.work')

  expect(browser.loadedUrls).toHaveLength(1)
  const url = browser.loadedUrls[0]
  if (url === undefined) throw new Error('Desktop login view did not load a URL')
  expect(new URL(url).searchParams.get('email')).toBe('u1+test@uouo.work')
})

it('puts the one-use Office session grant in the URL fragment', async () => {
  const { BrowserWindow } = await import('electron')
  const owner = new BrowserWindow({ width: 800, height: 600 })
  const windows = new DesktopUouoWorkWindows(() => {})
  const handoff = {
    ticket: 'T'.repeat(43), verifier: 'V'.repeat(43), expiresAt: new Date(Date.now() + 60_000).toISOString(),
  }

  await windows.openOffice(owner, 'https://dev.uouo.work', 'b0ae56c5-44bc-4a57-8bcb-d39c7742ad4f', handoff, 'messages', 'search')

  const loaded = browser.loadedUrls[0]
  if (loaded === undefined) throw new Error('Desktop Office view did not load a URL')
  const office = new URL(loaded)
  const fragment = new URLSearchParams(office.hash.slice(1))
  expect(office.pathname).toBe('/harness/office-session')
  expect(office.searchParams.get('tenant_id')).toBe('b0ae56c5-44bc-4a57-8bcb-d39c7742ad4f')
  expect(office.searchParams.get('return_to')).toBe('/messages')
  expect(office.searchParams.get('topbar_action')).toBe('search')
  expect(fragment.get('office_ticket')).toBe(handoff.ticket)
  expect(fragment.get('office_verifier')).toBe(handoff.verifier)
  expect(office.search).not.toContain(handoff.ticket)
  expect(office.search).not.toContain(handoff.verifier)
})

it('continues sign-out when the Uouo Work browser logout request fails', async () => {
  browser.fetch.mockRejectedValueOnce(new Error('network unavailable'))
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const windows = new DesktopUouoWorkWindows(() => {})

  await expect(windows.logoutBrowserSession('https://dev.uouo.work')).resolves.toBeUndefined()

  expect(browser.fetch).toHaveBeenCalledWith('https://dev.uouo.work/api/v1/auth/logout', expect.objectContaining({
    method: 'POST', mode: 'no-cors', credentials: 'include',
  }))
  expect(warning).toHaveBeenCalledWith('desktop Uouo Work browser logout could not be confirmed', 'Error')
})

it('continues sign-out when Uouo Work refuses the browser logout request', async () => {
  browser.fetch.mockResolvedValueOnce(new Response(null, { status: 503 }))
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const windows = new DesktopUouoWorkWindows(() => {})

  await expect(windows.logoutBrowserSession('https://dev.uouo.work')).resolves.toBeUndefined()

  expect(warning).toHaveBeenCalledWith('desktop Uouo Work browser logout could not be confirmed', 'Error')
})

it('reports when the user closes the active authorization window', async () => {
  const windows = new DesktopUouoWorkWindows(() => {})
  const onUserClose = vi.fn()

  await windows.openAuthorization('https://dev.uouo.work/harness/authorize?state=0123456789abcdef0123456789abcdef',
    'http://127.0.0.1:3081/uouo/oauth/callback', 'https://dev.uouo.work', 'http://127.0.0.1:3081', onUserClose)
  browser.windows[0]?.close()

  expect(onUserClose).toHaveBeenCalledOnce()
})

it('starts Desktop authorization on the canonical Uouo Work login page and returns to PKCE authorization', async () => {
  const windows = new DesktopUouoWorkWindows(() => {})
  const authorizeUrl = 'https://dev.uouo.work/harness/authorize?state=0123456789abcdef0123456789abcdef'

  await windows.openAuthorization(authorizeUrl,
    'http://127.0.0.1:3081/uouo/oauth/callback', 'https://dev.uouo.work', 'http://127.0.0.1:3081')

  const loaded = browser.loadedUrls[0]
  if (loaded === undefined) throw new Error('Desktop authorization did not load a URL')
  const login = new URL(loaded)
  expect(login.pathname).toBe('/login')
  expect(login.searchParams.get('dsh_client')).toBe('1')
  const returnTo = login.searchParams.get('return_to')
  expect(returnTo).not.toBeNull()
  const authorization = new URL(returnTo ?? '')
  expect(authorization.pathname).toBe('/harness/authorize')
  expect(authorization.searchParams.get('state')).toBe('0123456789abcdef0123456789abcdef')
  expect(authorization.searchParams.get('dsh_client')).toBe('1')
})

it('opens the canonical Uouo Work login page in the system browser for Desktop authorization', async () => {
  const { shell } = await import('electron')
  const windows = new DesktopUouoWorkWindows(() => {})
  const authorizeUrl = 'https://dev.uouo.work/harness/authorize?state=0123456789abcdef0123456789abcdef'

  await windows.openAuthorizationInSystemBrowser(authorizeUrl,
    'http://127.0.0.1:3081/uouo/oauth/callback', 'https://dev.uouo.work', 'http://127.0.0.1:3081')

  expect(browser.windows).toHaveLength(0)
  expect(shell.openExternal).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('https://dev.uouo.work:5174/login?'))
  const opened = new URL(vi.mocked(shell.openExternal).mock.calls[0]?.[0] as string)
  expect(opened.searchParams.get('dsh_client')).toBe('1')
  expect(new URL(opened.searchParams.get('return_to') ?? '').searchParams.get('state'))
    .toBe('0123456789abcdef0123456789abcdef')
})

it('does not report a programmatic authorization close as user cancellation', async () => {
  const windows = new DesktopUouoWorkWindows(() => {})
  const onUserClose = vi.fn()

  await windows.openAuthorization('https://dev.uouo.work/harness/authorize?state=0123456789abcdef0123456789abcdef',
    'http://127.0.0.1:3081/uouo/oauth/callback', 'https://dev.uouo.work', 'http://127.0.0.1:3081', onUserClose)
  windows.closeAuthorization()

  expect(onUserClose).not.toHaveBeenCalled()
})
