// @vitest-environment jsdom
/** The signed-out account menu starts Uouo authorization immediately. */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { LocaleSnapshot } from '@deepseek-ai/dsh-client-locale/client'
import type { UouoLoginAttemptId, UouoTenantId, UouoUserId } from '@deepseek-ai/dsh-uouowork-account/types'
import type { AccountMenuProps, AccountMenuPreferences } from '../src/client/AccountMenu.tsx'
import type { UouoAccountUiState } from '../src/client/account-ui.ts'
import type {} from '../src/client/index.ts'
import { AccountMenu } from '../src/client/AccountMenu.tsx'
import { zh } from '../src/client/locales.ts'

it('starts authorization from the signed-out profile menu without another sign-in click', async () => {
  const account: UouoAccountUiState = {
    snapshot: { status: 'signed-out', user: null, tenants: [], activeTenantId: null, attempt: null },
    loading: false, logoutPending: false, error: null, avatarError: null, loginRequest: null, avatarSrc: null,
  }
  const locale: LocaleSnapshot = { active: 'zh', locales: [], revision: 0 }
  const preferences: AccountMenuPreferences = {
    theme: 'light', themes: [{ id: 'light', colorScheme: 'light' }, { id: 'dark', colorScheme: 'dark' }],
  }
  const requestLogin = vi.fn(async (_openBrowser: (url: string) => void) => {})
  const props = {
    ...({} as AccountMenuProps),
    compact: false,
    useAccount: <T,>(select: (value: UouoAccountUiState) => T): T => select(account),
    useLocale: <T,>(select: (value: LocaleSnapshot) => T): T => select(locale),
    usePreferences: <T,>(select: (value: AccountMenuPreferences) => T): T => select(preferences),
    isDesktop: true,
    requestLogin,
    cancelLogin: async () => {},
    reopenAuthorization: async () => {},
    switchTenant: async () => {},
    logout: async () => {},
    openOffice: async () => {},
    saveAvatar: async () => {},
    retryTenants: async () => {},
    setLocale: () => {},
    setTheme: () => {},
    t: (key: string) => zh[key as keyof typeof zh] ?? key,
  } satisfies AccountMenuProps
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const actEnvironment = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true })

  try {
    await act(async () => { root.render(<AccountMenu {...props} />) })
    const trigger = container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')
    if (trigger === null) throw new Error('Account menu trigger was not rendered')
    await act(async () => { trigger.click() })
    const signedOutStatus = document.querySelector('[data-status="signed-out"]')
    expect(signedOutStatus?.textContent).toContain('未登录')
    expect(signedOutStatus?.textContent).not.toContain('离线')
    const signIn = [...document.querySelectorAll('button')]
      .find(button => button.textContent?.trim() === zh.signIn)
    if (signIn === undefined) throw new Error('Sign-in menu item was not rendered')
    await act(async () => { signIn.click() })

    expect(requestLogin).toHaveBeenCalledOnce()
  } finally {
    await act(async () => { root.unmount() })
    container.remove()
    if (actEnvironment === undefined) Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
    else Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', actEnvironment)
  }
})

it('shows pending authorization and opens its progress without starting a second attempt', async () => {
  const account: UouoAccountUiState = {
    snapshot: {
      status: 'signed-out', user: null, tenants: [], activeTenantId: null,
      attempt: { id: brandString<UouoLoginAttemptId>('attempt-1'), phase: 'waiting' },
    },
    loading: false, logoutPending: false, error: null, avatarError: null, loginRequest: null, avatarSrc: null,
  }
  const locale: LocaleSnapshot = { active: 'zh', locales: [], revision: 0 }
  const preferences: AccountMenuPreferences = { theme: 'light', themes: [] }
  const requestLogin = vi.fn(async (_openBrowser: (url: string) => void) => {})
  const props = {
    ...({} as AccountMenuProps),
    compact: false,
    useAccount: <T,>(select: (value: UouoAccountUiState) => T): T => select(account),
    useLocale: <T,>(select: (value: LocaleSnapshot) => T): T => select(locale),
    usePreferences: <T,>(select: (value: AccountMenuPreferences) => T): T => select(preferences),
    isDesktop: true,
    requestLogin,
    cancelLogin: async () => {},
    reopenAuthorization: async () => {},
    switchTenant: async () => {},
    logout: async () => {},
    openOffice: async () => {},
    saveAvatar: async () => {},
    retryTenants: async () => {},
    setLocale: () => {},
    setTheme: () => {},
    t: (key: string) => zh[key as keyof typeof zh] ?? key,
  } satisfies AccountMenuProps
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const actEnvironment = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true })

  try {
    await act(async () => { root.render(<AccountMenu {...props} />) })
    const trigger = container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')
    if (trigger === null) throw new Error('Account menu trigger was not rendered')
    expect(trigger.textContent).toContain(zh.loginInProgress)
    await act(async () => { trigger.click() })

    const status = document.querySelector('[data-status="authorizing"]')
    expect(status?.textContent).toContain('授权中')
    expect(status?.parentElement?.querySelector('strong')?.textContent).toBe(zh.loginInProgress)
    const progress = [...document.querySelectorAll('button')]
      .find(button => button.textContent?.trim() === '查看登录进度')
    if (progress === undefined) throw new Error('Login progress action was not rendered')
    await act(async () => { progress.click() })

    expect(document.body.textContent).toContain('请在浏览器窗口中完成登录')
    expect(requestLogin).not.toHaveBeenCalled()
  } finally {
    await act(async () => { root.unmount() })
    container.remove()
    if (actEnvironment === undefined) Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
    else Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', actEnvironment)
  }
})

it('renders the Host-confirmed signed-in identity and account status', async () => {
  const account: UouoAccountUiState = {
    snapshot: {
      status: 'signed-in',
      user: {
        id: brandString<UouoUserId>('user-1'), email: 'user@example.com', name: '测试用户', matrixUsername: 'u1',
      },
      tenants: [{ tenantId: brandString<UouoTenantId>('tenant-1'), name: '中国电信', status: 'active' }],
      activeTenantId: brandString<UouoTenantId>('tenant-1'),
      attempt: null,
    },
    loading: false, logoutPending: false, error: null, avatarError: null, loginRequest: null, avatarSrc: null,
  }
  const locale: LocaleSnapshot = { active: 'zh', locales: [], revision: 0 }
  const preferences: AccountMenuPreferences = { theme: 'light', themes: [] }
  const props = {
    ...({} as AccountMenuProps),
    compact: false,
    useAccount: <T,>(select: (value: UouoAccountUiState) => T): T => select(account),
    useLocale: <T,>(select: (value: LocaleSnapshot) => T): T => select(locale),
    usePreferences: <T,>(select: (value: AccountMenuPreferences) => T): T => select(preferences),
    isDesktop: true,
    requestLogin: async (_openBrowser: (url: string) => void) => {},
    cancelLogin: async () => {},
    reopenAuthorization: async () => {},
    switchTenant: async () => {},
    logout: async () => {},
    openOffice: async () => {},
    saveAvatar: async () => {},
    retryTenants: async () => {},
    setLocale: () => {},
    setTheme: () => {},
    t: (key: string) => zh[key as keyof typeof zh] ?? key,
  } satisfies AccountMenuProps
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const actEnvironment = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true })

  try {
    await act(async () => { root.render(<AccountMenu {...props} />) })
    const trigger = container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')
    if (trigger === null) throw new Error('Account menu trigger was not rendered')
    await act(async () => { trigger.click() })

    const signedInStatus = document.querySelector('[data-status="connected"]')
    expect(signedInStatus?.textContent).toContain(zh.statusOnline)
    expect(document.body.textContent).toContain('测试用户')
    expect(document.body.textContent).toContain('@u1:uouo.work')
    expect(document.body.textContent).not.toContain('离线')
    expect([...document.querySelectorAll('button')].some(button => button.textContent?.trim() === zh.signOut)).toBe(true)
  } finally {
    await act(async () => { root.unmount() })
    container.remove()
    if (actEnvironment === undefined) Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
    else Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', actEnvironment)
  }
})
