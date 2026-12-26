/** Per-account and per-tenant settings layering over live volatile configuration. */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { configurationFixture } from './configuration-fixture.ts'

describe('account-scoped settings', () => {
  it('isolates stored sections by account and tenant and reapplies them on tenant switch', async () => {
    const fixture = await configurationFixture()
    let owner: { userId: string; tenantId: string | null; origin: string } | undefined = {
      userId: 'user-1', tenantId: 'tenant-a', origin: 'https://work.example',
    }
    fixture.ctx.provide('uouoAccount', {
      activeOwnerScope: () => owner,
      activeTenantForUser: () => undefined,
    } as never)
    const entry = [...fixture.ctx.loader.entries()].find(row => row.options.id === 'first')!
    const liveCount = (): number => (entry.fiber!.effectiveConfig as { count: { get(): number } }).count.get()
    const value = (ns: string): unknown => fixture.ctx.settings.describe({ redactSecrets: true }).find(row => row.ns === ns)!.value

    expect(value('first')).toEqual({ count: 2, list: [] })
    await fixture.ctx.settings.update('first', { count: 5 })
    expect(value('first')).toEqual({ count: 5, list: [] })
    expect(liveCount()).toBe(5)

    owner = { userId: 'user-1', tenantId: 'tenant-b', origin: 'https://work.example' }
    fixture.ctx.emit('workspace/access-scope-changed')
    await vi.waitFor(() => { expect(liveCount()).toBe(2) })
    expect(value('first')).toEqual({ count: 2, list: [] })
    await fixture.ctx.settings.update('first', { count: 9 })
    expect(liveCount()).toBe(9)

    owner = { userId: 'user-2', tenantId: 'tenant-b', origin: 'https://work.example' }
    expect(value('first')).toEqual({ count: 2, list: [] })

    owner = { userId: 'user-1', tenantId: 'tenant-a', origin: 'https://work.example' }
    fixture.ctx.emit('workspace/access-scope-changed')
    await vi.waitFor(() => { expect(liveCount()).toBe(5) })
    expect(value('first')).toEqual({ count: 5, list: [] })
    expect(existsSync(join(fixture.profile.dir, 'settings-scopes.json'))).toBe(true)
  })

  it('reapplies the restored preference scope when the owner scope differs', async () => {
    const fixture = await configurationFixture()
    const preference: { userId: string; tenantId: string | null; origin: string } | undefined = {
      userId: 'user-1', tenantId: 'tenant-a', origin: 'https://work.example',
    }
    let owner: { userId: string; tenantId: string | null; origin: string } | undefined = undefined
    fixture.ctx.provide('uouoAccount', {
      activeOwnerScope: () => owner,
      activeSettingsScope: () => preference,
      activeTenantForUser: () => undefined,
    } as never)
    const entry = [...fixture.ctx.loader.entries()].find(row => row.options.id === 'first')!
    const liveCount = (): number => (entry.fiber!.effectiveConfig as { count: { get(): number } }).count.get()

    await fixture.ctx.settings.update('first', { count: 7 })
    expect(liveCount()).toBe(7)

    // A restored session can leave activeOwnerScope pointing elsewhere while the
    // scoped preference still names the signed-in account.
    owner = { userId: 'user-2', tenantId: 'tenant-b', origin: 'https://work.example' }
    fixture.ctx.emit('workspace/access-scope-changed')
    await vi.waitFor(() => { expect(liveCount()).toBe(7) })
  })
})
