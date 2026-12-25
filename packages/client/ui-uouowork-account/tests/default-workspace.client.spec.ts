import { Context } from '@deepseek-ai/cordis'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { WorkspaceId, WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { UouoAccountSnapshot, UouoTenantId, UouoUserId } from '@deepseek-ai/dsh-uouowork-account/types'
import { setImmediate } from 'node:timers/promises'
import { afterEach, expect, it, vi } from 'vitest'
import { apply } from '../src/client/index.ts'
import type { AccountMenuInjected } from '../src/client/AccountMenu.tsx'

const contexts: Context[] = []

class AccountFrameQueue {
  private readonly values: Array<{ readonly value: { readonly state: UouoAccountSnapshot }; readonly accept: () => void }> = []
  private readonly waiters: Array<(frame: AccountFrameQueue['values'][number] | undefined) => void> = []
  private closed = false

  push(state: UouoAccountSnapshot): void {
    const frame = { value: { state }, accept: vi.fn() }
    const waiter = this.waiters.shift()
    if (waiter !== undefined) waiter(frame)
    else this.values.push(frame)
  }

  close(): void {
    this.closed = true
    for (const waiter of this.waiters.splice(0)) waiter(undefined)
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<AccountFrameQueue['values'][number]> {
    while (!this.closed) {
      const frame = this.values.shift() ?? await new Promise<AccountFrameQueue['values'][number] | undefined>((resolve) => {
        this.waiters.push(resolve)
      })
      if (frame === undefined) return
      yield frame
    }
  }
}

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
})

it('initializes the active account and tenant default Workspace after tenant selection', async () => {
  const ctx = new Context()
  contexts.push(ctx)
  ctx.provide('locale', new LocaleRuntime(ctx))
  ctx.provide('theme', {
    getTheme: () => ({ preference: 'light', themes: [{ id: 'light', colorScheme: 'light' }] }),
  } as never)

  let accountMenu: AccountMenuInjected | undefined
  ctx.provide('slots', {
    inject: (_name: string, setup: () => unknown) => setup(),
    register: (options: { readonly name: string; readonly inject?: () => unknown }) => {
      if (options.name === 'shell.topbar.account' && options.inject !== undefined) {
        accountMenu = options.inject() as AccountMenuInjected
      }
      return () => {}
    },
  } as never)

  const tenantId = brandString<UouoTenantId>('tenant-mobile')
  const snapshot: UouoAccountSnapshot = {
    status: 'signed-in',
    user: { id: brandString<UouoUserId>('u1'), email: 'u1@uouo.work', name: 'u1' },
    tenants: [{ tenantId, name: 'China Mobile', status: 'active' }],
    activeTenantId: tenantId,
    attempt: null,
  }
  const initializeDefaultWorkspace = vi.fn(async () => undefined)
  const initializeDefaultModel = vi.fn(async () => undefined)
  const refreshSessions = vi.fn(async () => undefined)
  ctx.provide('uiWorkspace', {
    initializeDefaultWorkspace,
    currentSessionId: () => undefined,
    startSession: () => {},
  } as never)
  ctx.provide('sessions', {
    list: { getSnapshot: () => ({ ids: [], byId: {}, phase: 'ready' }) },
    refresh: refreshSessions,
    subagentAddress: () => undefined,
  } as never)
  ctx.provide('remote', {
    uouoworkAccount: { switchTenant: async () => ({ ok: true, value: snapshot }) },
    models: { initializeDefaultModel },
  } as never)
  ctx.provide('remoteAccess', {
    whenAccess: (_action: string, callback: () => unknown) => {
      if (callback.constructor.name !== 'GeneratorFunction') callback()
      return () => {}
    },
  } as never)

  apply(ctx)
  expect(accountMenu).toBeDefined()
  await accountMenu!.switchTenant(tenantId)

  expect(initializeDefaultWorkspace).toHaveBeenCalledExactlyOnceWith()
  expect(initializeDefaultModel).toHaveBeenCalledExactlyOnceWith()
  expect(refreshSessions).toHaveBeenCalledExactlyOnceWith({ replaceCatalog: true })
})

it('initializes again when the signed-in account scope changes in the account stream', async () => {
  const ctx = new Context()
  contexts.push(ctx)
  ctx.provide('locale', new LocaleRuntime(ctx))
  ctx.provide('theme', {
    getTheme: () => ({ preference: 'light', themes: [{ id: 'light', colorScheme: 'light' }] }),
  } as never)

  const queue = new AccountFrameQueue()
  ctx.effect(() => () => queue.close(), 'test account stream queue')
  ctx.provide('slots', {
    inject: (_name: string, setup: () => unknown) => setup(),
    register: () => () => {},
  } as never)

  const userId = brandString<UouoUserId>('u1')
  const tenantA = brandString<UouoTenantId>('tenant-a')
  const tenantB = brandString<UouoTenantId>('tenant-b')
  const account = (activeTenantId: UouoTenantId): UouoAccountSnapshot => ({
    status: 'signed-in',
    user: { id: userId, email: 'u1@uouo.work', name: 'u1' },
    tenants: [
      { tenantId: tenantA, name: 'China Telecom', status: 'active' },
      { tenantId: tenantB, name: 'China Mobile', status: 'active' },
    ],
    activeTenantId,
    attempt: null,
  })
  const workspace = {
    workspaceId: brandString<WorkspaceId>('default-workspace'),
    path: '/default-workspace', title: 'default-workspace', sessionIds: [],
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  } satisfies WorkspaceView
  const initializeDefaultWorkspace = vi.fn(async () => workspace)
  const initializeDefaultModel = vi.fn(async () => undefined)
  const refreshSessions = vi.fn(async () => undefined)
  ctx.provide('uiWorkspace', {
    initializeDefaultWorkspace,
    currentSessionId: () => undefined,
    startSession: () => {},
  } as never)
  ctx.provide('sessions', {
    list: { getSnapshot: () => ({ ids: [], byId: {}, phase: 'ready' }) },
    refresh: refreshSessions,
    subagentAddress: () => undefined,
  } as never)
  ctx.provide('remote', {
    $stream: () => queue,
    uouoworkAccount: {
      watch: async function* () {},
      getAvatar: async () => ({ ok: true, value: null }),
      getPreferences: async () => ({ ok: true, value: {} }),
    },
    models: { initializeDefaultModel },
  } as never)
  ctx.provide('remoteAccess', {
    whenAccess: (_action: string, callback: () => unknown) => {
      if (callback.constructor.name === 'GeneratorFunction') {
        const iterator = callback() as Generator<() => void, void, unknown>
        const setup = iterator.next()
        iterator.next()
        return () => { setup.value?.() }
      }
      callback()
      return () => {}
    },
  } as never)

  apply(ctx)
  queue.push(account(tenantA))
  await vi.waitFor(() => { expect(initializeDefaultWorkspace).toHaveBeenCalledTimes(1) })
  queue.push(account(tenantB))
  await vi.waitFor(() => { expect(initializeDefaultWorkspace).toHaveBeenCalledTimes(2) })
  queue.push(account(tenantB))
  await setImmediate()

  expect(initializeDefaultWorkspace).toHaveBeenCalledTimes(2)
  expect(initializeDefaultModel).toHaveBeenCalledExactlyOnceWith()
})
