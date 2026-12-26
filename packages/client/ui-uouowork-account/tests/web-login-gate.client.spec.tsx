// @vitest-environment jsdom
/** Keep the Web workspace blocked while account status loads without presenting sign-in prematurely. */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { ReactNode } from 'react'
import { expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { UouoUserId } from '@deepseek-ai/dsh-uouowork-account/types'
import type { UouoAccountUiState } from '../src/client/account-ui.ts'
import type { UouoWebLoginGateProps } from '../src/client/WebLoginGate.tsx'
import { UouoWebLoginGate } from '../src/client/WebLoginGate.tsx'
import { zh } from '../src/client/locales.ts'

vi.mock('@deepseek-ai/dsh-client-ui-primitives/client', () => ({
  Button: ({ children }: { children: ReactNode }) => <button>{children}</button>,
  Modal: ({ title, children }: { title: string; children: ReactNode }) => (
    <div role="dialog" aria-label={title}>{children}</div>
  ),
  StateDot: () => <span aria-hidden="true" />,
}))

function accountState(overrides: Partial<UouoAccountUiState> = {}): UouoAccountUiState {
  return {
    snapshot: null, loading: true, logoutPending: false, error: null, loginRequest: null, avatarSrc: null, avatarError: null,
    ...overrides,
  }
}

interface MountOptions {
  autoRecover?: boolean
  requestLogin?: (openBrowser: (url: string) => void) => Promise<void>
}

async function mount(account: UouoAccountUiState, options: MountOptions = {}) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const actEnvironment = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true })
  await act(async () => { root.render(gate(account, options)) })
  const rerender = async (next: UouoAccountUiState): Promise<void> => {
    await act(async () => { root.render(gate(next, options)) })
  }
  const unmount = async (): Promise<void> => {
    await act(async () => { root.unmount() })
    container.remove()
    if (actEnvironment === undefined) Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
    else Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', actEnvironment)
  }
  return { container, rerender, unmount }
}

function gate(account: UouoAccountUiState, options: MountOptions = {}) {
  return <UouoWebLoginGate
    {...({} as UouoWebLoginGateProps)}
    useAccount={select => select(account)}
    isDesktop={false}
    autoRecover={options.autoRecover ?? false}
    requestLogin={options.requestLogin ?? (async () => {})}
    cancelLogin={async () => {}}
    t={key => zh[key as keyof typeof zh] ?? key}
  />
}

it('shows a neutral blocking status while loading, then asks only confirmed signed-out users to sign in', async () => {
  const view = await mount(accountState())
  try {
    expect(view.container.querySelector('[role="dialog"][aria-label="正在加载账号…"]')).not.toBeNull()
    expect(view.container.querySelector('[role="status"][aria-label="正在加载账号…"]')).not.toBeNull()
    expect(view.container.querySelector('[role="dialog"][aria-label="登录 uouo.work"]')).toBeNull()

    await view.rerender(accountState({
      snapshot: { status: 'signed-out', user: null, tenants: [], activeTenantId: null, attempt: null },
      loading: false,
    }))
    expect(view.container.querySelector('[role="dialog"][aria-label="登录 uouo.work"]')).not.toBeNull()

    await view.rerender(accountState({
      snapshot: {
        status: 'signed-in',
        user: {
          id: brandString<UouoUserId>('user-1'), email: 'user@example.com', name: 'Test user', matrixUsername: 'test',
        },
        tenants: [], activeTenantId: null, attempt: null,
      },
      loading: false,
    }))
    expect(view.container.querySelector('[role="dialog"]')).toBeNull()
  } finally {
    await view.unmount()
  }
})

it('silently re-authorizes Web Agent sessions instead of flashing a sign-in dialog', async () => {
  window.sessionStorage.clear()
  const requestLogin = vi.fn(async () => {})
  const view = await mount(accountState({
    snapshot: { status: 'signed-out', user: null, tenants: [], activeTenantId: null, attempt: null },
    loading: false,
  }), { autoRecover: true, requestLogin })
  try {
    expect(requestLogin).toHaveBeenCalledTimes(1)
    expect(view.container.querySelector('[role="dialog"][aria-label="登录 uouo.work"]')).toBeNull()
    expect(view.container.querySelector('[role="status"]')).not.toBeNull()
  } finally {
    await view.unmount()
    window.sessionStorage.clear()
  }
})

it('falls back to the sign-in dialog once silent re-authorization fails', async () => {
  window.sessionStorage.clear()
  const requestLogin = vi.fn(async () => { throw new Error('authorization refused') })
  const view = await mount(accountState({
    snapshot: { status: 'signed-out', user: null, tenants: [], activeTenantId: null, attempt: null },
    loading: false,
  }), { autoRecover: true, requestLogin })
  try {
    expect(requestLogin).toHaveBeenCalledTimes(1)
    expect(view.container.querySelector('[role="dialog"][aria-label="登录 uouo.work"]')).not.toBeNull()
  } finally {
    await view.unmount()
    window.sessionStorage.clear()
  }
})

it('does not auto-recover while Web sign-out is pending', async () => {
  window.sessionStorage.clear()
  const requestLogin = vi.fn(async () => {})
  const view = await mount(accountState({
    snapshot: { status: 'signed-out', user: null, tenants: [], activeTenantId: null, attempt: null },
    loading: false, logoutPending: true,
  }), { autoRecover: true, requestLogin })
  try {
    expect(requestLogin).not.toHaveBeenCalled()
    expect(view.container.querySelector('[role="dialog"]')).toBeNull()
  } finally {
    await view.unmount()
    window.sessionStorage.clear()
  }
})
