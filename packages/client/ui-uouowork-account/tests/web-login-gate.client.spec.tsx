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

async function mount(account: UouoAccountUiState) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const actEnvironment = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true })
  await act(async () => { root.render(gate(account)) })
  const rerender = async (next: UouoAccountUiState): Promise<void> => {
    await act(async () => { root.render(gate(next)) })
  }
  const unmount = async (): Promise<void> => {
    await act(async () => { root.unmount() })
    container.remove()
    if (actEnvironment === undefined) Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
    else Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', actEnvironment)
  }
  return { container, rerender, unmount }
}

function gate(account: UouoAccountUiState) {
  return <UouoWebLoginGate
    {...({} as UouoWebLoginGateProps)}
    useAccount={select => select(account)}
    isDesktop={false}
    requestLogin={async () => {}}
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
