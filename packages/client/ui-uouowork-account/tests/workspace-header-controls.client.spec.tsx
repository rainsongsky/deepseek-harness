// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import type { WorkspaceHeaderControlsProps } from '../src/client/WorkspaceHeaderControls.tsx'
import { WorkspaceHeaderControls } from '../src/client/WorkspaceHeaderControls.tsx'
import type { UouoAccountUiState } from '../src/client/account-ui.ts'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

it('shows the Office and Agent modes in order with the reference icons', () => {
  const account: UouoAccountUiState = {
    snapshot: { status: 'signed-out', user: null, tenants: [], activeTenantId: null, attempt: null },
    loading: false, logoutPending: false, error: null, avatarError: null, loginRequest: null, avatarSrc: null,
  }
  const props = {
    ...({} as WorkspaceHeaderControlsProps),
    compact: false,
    useAccount: <T,>(select: (value: UouoAccountUiState) => T): T => select(account),
    isDesktop: true,
    switchTenant: async () => {},
    openOffice: async () => {},
    retryTenants: async () => {},
    t: (key: string) => zh[key as keyof typeof zh] ?? key,
  } satisfies WorkspaceHeaderControlsProps

  const { container } = render(<WorkspaceHeaderControls {...props} />)
  const modeGroup = screen.getByRole('group', { name: '当前模式: Agent 模式' })
  expect(modeGroup.textContent).toBe('办公模式Agent 模式')
  expect(container.querySelector('[data-icon="dsw-icon-briefcase-outline-regular"]')).not.toBeNull()
  expect(container.querySelector('[data-icon="dsw-icon-sparkle-regular"]')).not.toBeNull()
})
