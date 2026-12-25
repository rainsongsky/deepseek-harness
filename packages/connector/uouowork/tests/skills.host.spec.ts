import { Context } from '@deepseek-ai/cordis'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import { describe, expect, it, vi } from 'vitest'
import * as Uouowork from '../src/index.ts'

const firstTenant = 'fa8d86f5-171f-48c9-b2f6-71d7c389a91b'
const secondTenant = 'ea8d86f5-171f-48c9-b2f6-71d7c389a91b'
const readCapability = {
  id: 'business.schedules.search', version: '1', purpose: 'Search visible schedules', requiredPermissions: [], providerTypes: ['internal'],
  executable: true, tenantScope: 'tenant_member', objectScope: 'visible schedules', sideEffect: 'read_only',
  confirmationPolicy: 'none', requiresConfirmation: false, inputSchema: { period: { type: 'string' } },
}
const writeCapability = {
  ...readCapability, id: 'platform.schedule.create', sideEffect: 'write', confirmationPolicy: 'human_approval', requiresConfirmation: true,
}

function provideSessionQuery(ctx: Context, presetBySession: ReadonlyMap<string, string | null> = new Map()) {
  const observeSession = vi.fn(async (sessionId: string) => ({
    projections: { values: { agentPreset: presetBySession.get(sessionId) ?? null } },
    [Symbol.dispose]: vi.fn(),
  }))
  ctx.provide('sessionQuery', { observeSession } as never)
  return observeSession
}

describe('Uouo Work tenant skills', () => {
  it('curates published skills and linked read capabilities by the session preset', async () => {
    const ctx = new Context()
    const supplyChainCapability = { ...readCapability, id: 'business.supply_chain.records.list' }
    const productCapability = { ...readCapability, id: 'business.products.search' }
    const catalog = {
      tenantId: firstTenant,
      capabilities: [readCapability, supplyChainCapability, productCapability],
      skills: [
        { id: 'business-schedules', kind: 'skill', version: '1', name: 'Schedules', description: 'Schedules',
          instructions: 'Read schedules.', instructionsAvailable: true, capabilityIds: [readCapability.id], businessDomains: ['schedule', 'meeting'] },
        { id: 'supply-chain-copilot', kind: 'skill', version: '1', name: 'Supply chain', description: 'Supply chain',
          instructions: 'Review supply chain facts.', instructionsAvailable: true, capabilityIds: [supplyChainCapability.id], businessDomains: ['supply_chain'] },
        { id: 'business-products', kind: 'skill', version: '1', name: 'Products', description: 'Products',
          instructions: 'Search products.', instructionsAvailable: true, capabilityIds: [productCapability.id], businessDomains: ['product'] },
        { id: 'tenant:custom-forecast', kind: 'skill', version: '3', name: 'Forecast', description: 'Custom forecast',
          instructions: 'Review demand forecasts.', instructionsAvailable: true, capabilityIds: [supplyChainCapability.id], businessDomains: ['supply_chain'] },
        { id: 'legacy-unclassified', kind: 'skill', version: '1', name: 'Legacy', description: 'Legacy',
          instructions: 'Legacy instructions.', instructionsAvailable: true, capabilityIds: [] },
        { id: 'future-domain', kind: 'skill', version: '1', name: 'Future', description: 'Future domain',
          instructions: 'Future instructions.', instructionsAvailable: true, capabilityIds: [], businessDomains: ['finance'] },
      ],
    }
    const account = {
      getTenantForSession: vi.fn(async () => firstTenant),
      listCapabilitiesForSession: vi.fn(async () => catalog),
    }
    const tools = { register: vi.fn(() => () => {}) }
    const presetBySession = new Map([
      ['supply-session', 'business-supply-chain'],
      ['sales-session', 'business-sales'],
      ['production-session', 'business-production'],
      ['operations-session', 'business-operations'],
      ['unknown-session', 'business-unknown'],
      ['standard-session', null],
    ])
    try {
      await ctx.plugin(SkillRegistry)
      ctx.provide('uouoAccount', account as never)
      ctx.provide('tools', tools as never)
      const observeSession = provideSessionQuery(ctx, presetBySession)
      const registerProvider = vi.spyOn(ctx.skills, 'registerProvider')
      await ctx.plugin(Uouowork)
      const createProvider = registerProvider.mock.calls[0]?.[0]
      if (createProvider === undefined) throw new Error('Expected the Uouo Work Skill provider')
      const provider = createProvider({ signal: new AbortController().signal, invalidate: vi.fn() })

      const supplyCandidates = await provider.list({ sessionId: 'supply-session' } as never)
      const salesCandidates = await provider.list({ sessionId: 'sales-session' } as never)
      const productionCandidates = await provider.list({ sessionId: 'production-session' } as never)
      const operationsCandidates = await provider.list({ sessionId: 'operations-session' } as never)
      const unknownCandidates = await provider.list({ sessionId: 'unknown-session' } as never)
      const standardCandidates = await provider.list({ sessionId: 'standard-session' } as never)
      const candidates = (value: typeof supplyCandidates) => 'candidates' in value ? value.candidates : value
      const supply = candidates(supplyCandidates)
      const sales = candidates(salesCandidates)
      const production = candidates(productionCandidates)
      const operations = candidates(operationsCandidates)
      const unknown = candidates(unknownCandidates)
      const standard = candidates(standardCandidates)
      const skillIds = (value: typeof supply) => value.flatMap((candidate) => {
        const id = candidate.metadata?.uouoSkillId
        return typeof id === 'string' ? [id] : []
      })
      const capabilityIds = (value: typeof supply) => value.flatMap((candidate) => {
        const id = candidate.metadata?.uouoCapabilityId
        return typeof id === 'string' ? [id] : []
      })

      expect(skillIds(supply)).toEqual(['supply-chain-copilot', 'business-products', 'tenant:custom-forecast'])
      expect(capabilityIds(supply)).toEqual([
        supplyChainCapability.id, productCapability.id,
      ])
      expect(skillIds(sales)).toEqual(['business-products'])
      expect(capabilityIds(sales)).toEqual([productCapability.id])
      expect(skillIds(production)).toEqual(['supply-chain-copilot', 'business-products', 'tenant:custom-forecast'])
      expect(skillIds(operations)).toEqual([
        'business-schedules', 'supply-chain-copilot', 'business-products', 'tenant:custom-forecast',
      ])
      expect(unknown).toEqual([])
      expect(skillIds(standard)).toEqual([
        'business-schedules', 'supply-chain-copilot', 'business-products', 'tenant:custom-forecast',
        'legacy-unclassified', 'future-domain',
      ])

      const supplySkill = supply.find(candidate => candidate.metadata?.uouoSkillId === 'supply-chain-copilot')
      if (supplySkill === undefined) throw new Error('Expected the supply-chain Skill')
      expect((await provider.get(supplySkill, { sessionId: 'supply-session' } as never))?.content)
        .toContain('Review supply chain facts.')
      expect(supplySkill.metadata?.businessDomains).toEqual(['supply_chain'])
      const productSkill = sales.find(candidate => candidate.metadata?.uouoSkillId === 'business-products')
      if (productSkill === undefined) throw new Error('Expected the product Skill')
      expect((await provider.get(productSkill, { sessionId: 'sales-session' } as never))?.content)
        .not.toContain('uouowork_supply_chain_receipt_report')
      expect(await provider.get(supplySkill, { sessionId: 'sales-session' } as never)).toBeUndefined()
      expect(observeSession).toHaveBeenCalled()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('hands off every supported business domain without changing its Task context', async () => {
    const ctx = new Context()
    const domains = ['schedule', 'meeting', 'message', 'group', 'workflow', 'product', 'partner', 'supply_chain'] as const
    const account = {
      getTenantForSession: vi.fn(async () => firstTenant),
      listCapabilitiesForSession: vi.fn(async () => ({ tenantId: firstTenant, capabilities: [], skills: [] })),
      getServiceOrigin: () => 'https://uouo.example',
      handoffTaskForSession: vi.fn(async (_sessionId: string, input: { domain: typeof domains[number]; title?: string; goal: string }) => ({
        taskId: `task-${input.domain}`, domain: input.domain, title: input.title ?? input.goal, status: 'draft' as const,
        createdAt: '2026-12-17T00:00:00.000Z', updatedAt: '2026-12-17T00:00:00.000Z',
      })),
    }
    const registeredTools = new Map<string, { execute: (args: never, exec: never) => Promise<unknown> }>()
    const tools = { register: vi.fn((tool: { name: string; execute: (args: never, exec: never) => Promise<unknown> }) => {
      registeredTools.set(tool.name, tool)
      return () => {}
    }) }
    try {
      await ctx.plugin(SkillRegistry)
      ctx.provide('uouoAccount', account as never)
      ctx.provide('tools', tools as never)
      provideSessionQuery(ctx)
      await ctx.plugin(Uouowork)
      const tool = registeredTools.get('uouowork_task_handoff')
      expect(tool).toBeDefined()
      for (const [index, domain] of domains.entries()) {
        const callId = `handoff-call-${index}`
        const result = await tool!.execute({ domain, goal: `Handle ${domain} work` } as never, {
          agent: { id: 'session-a' }, callId, signal: new AbortController().signal,
        } as never)
        expect(result).toMatchObject({ taskId: `task-${domain}`, domain, status: 'draft' })
        expect(account.handoffTaskForSession).toHaveBeenNthCalledWith(index + 1, 'session-a', {
          requestId: callId, domain, goal: `Handle ${domain} work`,
        }, expect.any(AbortSignal))
      }
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('invokes the read-only capability through the current Harness Session', async () => {
    const ctx = new Context()
    const result = { kind: 'internal-product-search', total: 1, records: [{ id: 'product-1', name: 'Industrial valve', sku: 'VALVE-01' }] }
    const account = {
      invokeCapabilityForSession: vi.fn(async () => result),
    }
    const registeredTools = new Map<string, { execute: (args: never, exec: never) => Promise<unknown> }>()
    const tools = { register: vi.fn((tool: { name: string; execute: (args: never, exec: never) => Promise<unknown> }) => {
      registeredTools.set(tool.name, tool)
      return () => {}
    }) }
    const signal = new AbortController().signal
    try {
      await ctx.plugin(SkillRegistry)
      ctx.provide('uouoAccount', account as never)
      ctx.provide('tools', tools as never)
      provideSessionQuery(ctx)
      await ctx.plugin(Uouowork)
      const tool = registeredTools.get('uouowork_capability')
      expect(tool).toBeDefined()

      const value = await tool!.execute({ capability_id: 'business.products.search',
        input: { query: 'industrial valve', limit: 10, offset: 0 } } as never, {
        agent: { id: 'session-a' }, callId: 'capability-call-1', signal,
      } as never)

      expect(value).toEqual(result)
      expect(account.invokeCapabilityForSession).toHaveBeenCalledWith('session-a', 'business.products.search',
        { query: 'industrial valve', limit: 10, offset: 0 }, signal)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('returns mapped calendar conflicts without assuming a records list', async () => {
    const ctx = new Context()
    const result = { capabilityId: 'calendar.conflicts.read', kind: 'calendar-conflicts',
      conflicts: [{ startsAt: '2026-12-18T09:00:00.000Z', endsAt: '2026-12-18T09:30:00.000Z', allDay: false }] } as const
    const invokeCapabilityForSession = vi.fn(async () => result)
    const account = { invokeCapabilityForSession }
    const registeredTools = new Map<string, { execute: (args: never, exec: never) => Promise<unknown> }>()
    const tools = { register: vi.fn((tool: { name: string; execute: (args: never, exec: never) => Promise<unknown> }) => {
      registeredTools.set(tool.name, tool)
      return () => {}
    }) }
    const signal = new AbortController().signal
    try {
      await ctx.plugin(SkillRegistry)
      ctx.provide('uouoAccount', account as never)
      ctx.provide('tools', tools as never)
      provideSessionQuery(ctx)
      await ctx.plugin(Uouowork)
      const tool = registeredTools.get('uouowork_capability')
      expect(tool).toBeDefined()

      const value = await tool!.execute({ capability_id: 'calendar.conflicts.read', input: {
        partnerId: '11111111-1111-4111-8111-111111111111',
        startsAt: '2026-12-18T08:00:00.000Z', endsAt: '2026-12-18T10:00:00.000Z',
      } } as never, { agent: { id: 'session-a' }, callId: 'calendar-call-1', signal } as never)

      expect(value).toEqual(result)
      expect(invokeCapabilityForSession).toHaveBeenCalledWith('session-a', 'calendar.conflicts.read', {
        partnerId: '11111111-1111-4111-8111-111111111111',
        startsAt: '2026-12-18T08:00:00.000Z', endsAt: '2026-12-18T10:00:00.000Z',
      }, signal)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('exposes direct write capabilities and their input schemas in the loaded Skill body', async () => {
    const ctx = new Context()
    const directWrite = { ...readCapability, id: 'platform.schedule.create', sideEffect: 'write',
      confirmationPolicy: 'user_confirmation', requiresConfirmation: true,
      inputSchema: { startsAt: { type: 'string' }, endsAt: { type: 'string' } } }
    const account = {
      getTenantForSession: vi.fn(async () => firstTenant),
      listCapabilitiesForSession: vi.fn(async () => ({
        tenantId: firstTenant, capabilities: [readCapability, directWrite],
        skills: [{ id: 'business-schedules', kind: 'skill', version: '1', name: 'Schedules',
          description: 'Create schedules.', instructions: `Use ${directWrite.id} to create schedules.`,
          instructionsAvailable: true, capabilityIds: [readCapability.id, directWrite.id], businessDomains: ['schedule'] }],
      })),
    }
    const tools = { register: vi.fn(() => () => {}) }
    try {
      await ctx.plugin(SkillRegistry)
      const registerProvider = vi.spyOn(ctx.skills, 'registerProvider')
      ctx.provide('uouoAccount', account as never)
      ctx.provide('tools', tools as never)
      provideSessionQuery(ctx)
      await ctx.plugin(Uouowork)
      const provider = registerProvider.mock.calls[0]?.[0]({ signal: new AbortController().signal, invalidate: vi.fn() })
      const observation = await provider!.list({ sessionId: 'session-a' } as never)
      const candidates = 'candidates' in observation ? observation.candidates : observation
      expect(candidates.some(candidate => candidate.metadata?.uouoCapabilityId === directWrite.id)).toBe(true)
      const skillCandidate = candidates.find(candidate => candidate.metadata?.uouoSkillId === 'business-schedules')
      expect(skillCandidate?.metadata?.capabilityIds).toEqual([readCapability.id, directWrite.id])
      const loaded = await provider!.get(skillCandidate!, { sessionId: 'session-a' } as never)
      expect(loaded?.content).toContain('without creating a Uouo Work Agent Task')
      expect(loaded?.content).toContain('## Direct write input schemas')
      expect(loaded?.content).toContain('"startsAt"')
      expect(loaded?.content).toContain(`Use ${directWrite.id} to create schedules.`)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('exposes read-only capability input schemas in the loaded Skill body', async () => {
    const ctx = new Context()
    const readWithSchema = {
      ...readCapability, id: 'uouowork.sales.order_search',
      inputSchema: { type: 'object', properties: { search: { type: 'string' }, limit: { type: 'integer' } }, required: [] },
    }
    const account = {
      getTenantForSession: vi.fn(async () => firstTenant),
      listCapabilitiesForSession: vi.fn(async () => ({
        tenantId: firstTenant, capabilities: [readWithSchema],
        skills: [{ id: 'uouo-erp-sales-crm', kind: 'skill', version: '1', name: 'Sales',
          description: 'Query sales orders.', instructions: `Use ${readWithSchema.id} to query orders.`,
          instructionsAvailable: true, capabilityIds: [readWithSchema.id], businessDomains: ['sales'] }],
      })),
    }
    const tools = { register: vi.fn(() => () => {}) }
    try {
      await ctx.plugin(SkillRegistry)
      const registerProvider = vi.spyOn(ctx.skills, 'registerProvider')
      ctx.provide('uouoAccount', account as never)
      ctx.provide('tools', tools as never)
      provideSessionQuery(ctx)
      await ctx.plugin(Uouowork)
      const provider = registerProvider.mock.calls[0]?.[0]({ signal: new AbortController().signal, invalidate: vi.fn() })
      const observation = await provider!.list({ sessionId: 'session-a' } as never)
      const candidates = 'candidates' in observation ? observation.candidates : observation
      const skillCandidate = candidates.find(candidate => candidate.metadata?.uouoSkillId === 'uouo-erp-sales-crm')
      const loaded = await provider!.get(skillCandidate!, { sessionId: 'session-a' } as never)
      expect(loaded?.content).toContain('## Direct read input schemas')
      expect(loaded?.content).toContain(`### ${readWithSchema.id} input schema`)
      expect(loaded?.content).toContain('"search"')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('returns a recoverable invalid_input result with the exact input schema on HTTP 400', async () => {
    const ctx = new Context()
    const inputSchema = { type: 'object', properties: { search: { type: 'string' } }, required: [] }
    const account = {
      getTenantForSession: vi.fn(async () => firstTenant),
      listCapabilitiesForSession: vi.fn(async () => ({
        tenantId: firstTenant, capabilities: [{ ...readCapability, id: 'uouowork.sales.order_search', inputSchema }], skills: [],
      })),
      invokeCapabilityForSession: vi.fn(async () => {
        throw new Error('Uouo Work returned HTTP 400 (INVALID_INPUT) at /api/v1/harness/tenants/x/capabilities/uouowork.sales.order_search/execute.')
      }),
    }
    const registeredTools = new Map<string, { execute: (args: never, exec: never) => Promise<unknown> }>()
    const tools = { register: vi.fn((tool: { name: string; execute: (args: never, exec: never) => Promise<unknown> }) => {
      registeredTools.set(tool.name, tool)
      return () => {}
    }) }
    try {
      await ctx.plugin(SkillRegistry)
      ctx.provide('uouoAccount', account as never)
      ctx.provide('tools', tools as never)
      provideSessionQuery(ctx)
      await ctx.plugin(Uouowork)
      const tool = registeredTools.get('uouowork_capability')
      expect(tool).toBeDefined()
      const value = await tool!.execute({ capability_id: 'uouowork.sales.order_search',
        input: { customerName: 'Gemini Furniture' } } as never, {
        agent: { id: 'session-a' }, callId: 'capability-invalid-1', signal: new AbortController().signal,
      } as never)
      expect(value).toMatchObject({ status: 'invalid_input', capability_id: 'uouowork.sales.order_search', input_schema: inputSchema })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('invokes a direct write capability without recording an Agent Task', async () => {
    const ctx = new Context()
    const result = { capabilityId: 'platform.schedule.create', kind: 'capability-result',
      data: { scheduleId: 'schedule-1', title: '拜访 Ready Mat' } }
    const invokeCapabilityForSession = vi.fn(async () => result)
    const account = { invokeCapabilityForSession }
    const registeredTools = new Map<string, { execute: (args: never, exec: never) => Promise<unknown> }>()
    const tools = { register: vi.fn((tool: { name: string; execute: (args: never, exec: never) => Promise<unknown> }) => {
      registeredTools.set(tool.name, tool)
      return () => {}
    }) }
    const signal = new AbortController().signal
    try {
      await ctx.plugin(SkillRegistry)
      ctx.provide('uouoAccount', account as never)
      ctx.provide('tools', tools as never)
      provideSessionQuery(ctx)
      await ctx.plugin(Uouowork)
      const tool = registeredTools.get('uouowork_capability')
      expect(tool).toBeDefined()

      const value = await tool!.execute({ capability_id: 'platform.schedule.create', input: {
        title: '拜访 Ready Mat', startsAt: '2026-12-26T16:00:00.000Z', endsAt: '2026-12-26T17:00:00.000Z', timezone: 'Asia/Shanghai',
      } } as never, { agent: { id: 'session-a' }, callId: 'schedule-call-1', signal } as never)

      expect(value).toEqual(result)
      expect(invokeCapabilityForSession).toHaveBeenCalledWith('session-a', 'platform.schedule.create', {
        title: '拜访 Ready Mat', startsAt: '2026-12-26T16:00:00.000Z', endsAt: '2026-12-26T17:00:00.000Z', timezone: 'Asia/Shanghai',
      }, signal)
      expect(registeredTools.has('uouowork_task_handoff')).toBe(true)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('invokes a read-only capability through the current Harness Session', async () => {
    const ctx = new Context()
    const result = { kind: 'internal-product-search', total: 1, records: [{ id: 'product-1', name: 'Industrial valve', sku: 'VALVE-01' }] }
    const invokeCapabilityForSession = vi.fn(async () => result)
    const account = { invokeCapabilityForSession }
    const registeredTools = new Map<string, { execute: (args: never, exec: never) => Promise<unknown> }>()
    const tools = { register: vi.fn((tool: { name: string; execute: (args: never, exec: never) => Promise<unknown> }) => {
      registeredTools.set(tool.name, tool)
      return () => {}
    }) }
    const signal = new AbortController().signal
    try {
      await ctx.plugin(SkillRegistry)
      ctx.provide('uouoAccount', account as never)
      ctx.provide('tools', tools as never)
      provideSessionQuery(ctx)
      await ctx.plugin(Uouowork)
      const tool = registeredTools.get('uouowork_capability')
      expect(tool).toBeDefined()

      const value = await tool!.execute({ capability_id: 'business.products.search',
        input: { query: 'industrial valve', limit: 10, offset: 0 } } as never, {
        agent: { id: 'session-a' }, callId: 'capability-call-1', signal,
      } as never)

      expect(value).toEqual(result)
      expect(invokeCapabilityForSession).toHaveBeenCalledWith('session-a', 'business.products.search',
        { query: 'industrial valve', limit: 10, offset: 0 }, signal)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('loads the tenant-published skill body and exposes only linked read-only capabilities', async () => {
    const ctx = new Context()
    const account = {
      getTenantForSession: vi.fn(async (sessionId: string) => sessionId === 'session-b' ? secondTenant : firstTenant),
      listCapabilitiesForSession: vi.fn(async () => ({ tenantId: firstTenant,
        capabilities: [readCapability, writeCapability],
        skills: [{ id: 'supply-chain-review', kind: 'skill', version: '7', name: 'Supply chain review',
          description: `Review replenishment risks with ${writeCapability.id}.`,
          instructions: `Use ${readCapability.id} to read schedules and ${writeCapability.id} to create meetings.`, instructionsAvailable: true,
          capabilityIds: [readCapability.id, writeCapability.id], businessDomains: ['supply_chain'] }],
      })),
    }
    const tools = { register: vi.fn(() => () => {}) }
    const control = { signal: new AbortController().signal, invalidate: vi.fn() }
    try {
      await ctx.plugin(SkillRegistry)
      const registerProvider = vi.spyOn(ctx.skills, 'registerProvider')
      ctx.provide('uouoAccount', account as never)
      ctx.provide('tools', tools as never)
      provideSessionQuery(ctx)
      await ctx.plugin(Uouowork)
      expect(tools.register).toHaveBeenCalledTimes(13)

      const createProvider = registerProvider.mock.calls[0]?.[0]
      if (createProvider === undefined) throw new Error('Expected the Uouo Work Skill provider')
      const provider = createProvider(control)
      const observation = await provider.list({ sessionId: 'session-a' } as never)
      const candidates = 'candidates' in observation ? observation.candidates : observation
      expect(candidates).toHaveLength(2)
      const skillCandidate = candidates.find(candidate => candidate.metadata?.uouoSkillId === 'supply-chain-review')
      const readCapabilityCandidate = candidates.find(candidate => candidate.metadata?.uouoCapabilityId === readCapability.id)
      expect(skillCandidate?.description).not.toContain(writeCapability.id)
      expect(skillCandidate?.metadata?.capabilityIds).toEqual([readCapability.id])
      expect(readCapabilityCandidate).toBeDefined()
      expect(candidates.some(candidate => candidate.metadata?.uouoCapabilityId === writeCapability.id)).toBe(false)

      const skill = candidates.find(candidate => candidate.metadata?.uouoSkillId === 'supply-chain-review')
      if (skill === undefined) throw new Error('Expected the published Uouo Work Skill')
      const loaded = await provider.get(skill, { sessionId: 'session-a' } as never)
      expect(loaded?.content).toContain(`Use ${readCapability.id} to read schedules`)
      expect(loaded?.content).not.toContain(writeCapability.id)
      expect(loaded?.content).toContain('the Uouo Work Agent Task operation')
      expect(loaded?.content).toContain('for example group collaboration requests')
      expect(loaded?.content).toContain('Matrix message/group/meeting capabilities require the user to enable Matrix delegation')
      expect(loaded?.content).toContain('without creating a Uouo Work Agent Task')
      expect(loaded?.content).toContain('never treat a capability result as human approval')
      expect(loaded?.content).toContain('`source_reports_delay`')
      expect(loaded?.content).toContain('`expected_date_elapsed`')
      expect(loaded?.content).toContain('`expected_date_elapsed_unconfirmed`')
      expect(loaded?.content).toContain('Do not merge these classes or infer a customer SLA breach')
      expect(loaded?.content).toContain('call `uouowork_supply_chain_facts` again to read its current review status')
      expect(loaded?.content).toContain(readCapability.id)
      expect(loaded?.content).not.toContain(writeCapability.id)
      expect(await provider.get(skill, { sessionId: 'session-b' } as never)).toBeUndefined()
      expect(account.listCapabilitiesForSession).toHaveBeenCalledTimes(2)
      ctx.emit('uouo-account/tenant-changed', secondTenant as never)
      expect(control.invalidate).toHaveBeenCalledOnce()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('preserves the validated supply-chain facts projection for the Copilot', async () => {
    const ctx = new Context()
    const supplyChainFacts = {
      scenario: 'inventory_replenishment',
      source: 'live_replenishment_facts',
      synthetic: false,
      supplyChain: { sku: 'SKU-1', logisticsExceptions: [
        { code: 'source_reports_delay', sku: 'SKU-1', state: 'delayed', isStale: false },
        { code: 'expected_date_elapsed', sku: 'SKU-1', state: 'confirmed', isStale: false },
        { code: 'expected_date_elapsed_unconfirmed', sku: 'SKU-2', state: 'unconfirmed', isStale: true },
      ] },
      calculation: { recommendedQuantity: 12 },
      sandboxScenario: null,
      syntheticReservation: null,
      decisionFreshness: { decisionEventId: 'decision-1', matchesCurrentFacts: false },
      approval: { workflowInstanceId: 42, decisionEventId: 'decision-1', workflowStatus: 'completed', approved: true },
      handoff: { mode: 'manual_handoff', status: 'created', occurredAt: '2026-12-17T00:00:00.000Z' },
      receipt: { status: 'reported', phase: 'manual', externalReference: 'PO-123',
        occurredAt: '2026-12-17T00:00:00.000Z', reviewStatus: 'pending_review' },
    } as const
    const transferFacts = {
      scenario: 'inventory_transfer', source: 'live_transfer_facts', synthetic: false,
      evaluatedAt: '2026-12-17T00:01:00.000Z',
      facts: { sourceLocationId: 'WH-A', destinationLocationId: 'WH-B' },
      calculation: { status: 'waiting_for_data', blockers: ['SOURCE_INVENTORY_MISSING'] },
      decisionFreshness: { decisionEventId: 'decision-transfer', matchesCurrentFacts: false },
      approval: null, handoff: null, receipt: null,
    } as const
    const getSupplyChainFactsForSession = vi.fn()
      .mockResolvedValueOnce(supplyChainFacts)
      .mockResolvedValueOnce(transferFacts)
    const account = {
      getTenantForSession: vi.fn(async () => firstTenant),
      listCapabilitiesForSession: vi.fn(async () => ({ tenantId: firstTenant, capabilities: [], skills: [] })),
      getSupplyChainFactsForSession,
    }
    const registeredTools = new Map<string, { execute: (args: never, exec: never) => Promise<unknown> }>()
    const tools = { register: vi.fn((tool: { name: string; execute: (args: never, exec: never) => Promise<unknown> }) => {
      registeredTools.set(tool.name, tool)
      return () => {}
    }) }
    try {
      await ctx.plugin(SkillRegistry)
      ctx.provide('uouoAccount', account as never)
      ctx.provide('tools', tools as never)
      provideSessionQuery(ctx)
      await ctx.plugin(Uouowork)

      const tool = registeredTools.get('uouowork_supply_chain_facts')
      expect(tool).toBeDefined()
      const result = await tool!.execute({ task_id: 'task-1', record_id: 'record-1' } as never, {
        agent: { id: 'session-a' }, signal: new AbortController().signal,
      } as never)
      expect(result).toEqual(supplyChainFacts)
      expect(account.getSupplyChainFactsForSession).toHaveBeenCalledWith(
        'session-a', 'task-1', 'record-1', expect.any(AbortSignal),
      )
      const transferResult = await tool!.execute({ task_id: 'task-1', record_id: 'record-transfer' } as never, {
        agent: { id: 'session-a' }, signal: new AbortController().signal,
      } as never)
      expect(transferResult).toEqual(transferFacts)
      expect(transferResult).not.toHaveProperty('supplyChain')
      expect(transferResult).not.toHaveProperty('sandboxScenario')
      expect(getSupplyChainFactsForSession).toHaveBeenLastCalledWith(
        'session-a', 'task-1', 'record-transfer', expect.any(AbortSignal),
      )
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('creates a task-linked replenishment record using the Harness tool call as its idempotency key', async () => {
    const ctx = new Context()
    const record = { id: 'a4b760dd-e108-4253-aac9-f142b903a810', scenario: 'inventory_replenishment' as const,
      title: 'Stock review', sku: 'SKU-1', productId: '2e7a83d0-49d9-41cb-b8a5-27193a966ebc',
      variantId: '1fd1a42f-3609-4953-b024-da6a35f4cd99', siteCode: 'US', locationId: 'WH-1', synthetic: false,
      source: { kind: 'user_input' as const }, createdAt: '2026-12-17T00:00:00.000Z', updatedAt: '2026-12-17T00:00:00.000Z' }
    const account = {
      getTenantForSession: vi.fn(async () => firstTenant),
      listCapabilitiesForSession: vi.fn(async () => ({ tenantId: firstTenant, capabilities: [], skills: [] })),
      createSupplyChainRecordForSession: vi.fn(async () => ({ created: true, record })),
    }
    const registeredTools = new Map<string, { execute: (args: never, exec: never) => Promise<unknown> }>()
    const tools = { register: vi.fn((tool: { name: string; execute: (args: never, exec: never) => Promise<unknown> }) => {
      registeredTools.set(tool.name, tool)
      return () => {}
    }) }
    try {
      await ctx.plugin(SkillRegistry)
      ctx.provide('uouoAccount', account as never)
      ctx.provide('tools', tools as never)
      provideSessionQuery(ctx)
      await ctx.plugin(Uouowork)
      const tool = registeredTools.get('uouowork_supply_chain_record_create')
      expect(tool).toBeDefined()
      const result = await tool!.execute({ task_id: 'task-1', sku: 'SKU-1', product_id: record.productId,
        variant_id: record.variantId, site_code: 'US', location_id: 'WH-1' } as never, {
        agent: { id: 'session-a' }, callId: 'stable-call-id', signal: new AbortController().signal,
      } as never)
      expect(result).toEqual({ created: true, record })
      expect(account.createSupplyChainRecordForSession).toHaveBeenCalledWith('session-a', 'task-1', {
        sku: 'SKU-1', productId: record.productId, variantId: record.variantId,
        siteCode: 'US', locationId: 'WH-1', idempotencyKey: 'stable-call-id',
      }, expect.any(AbortSignal))
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('records a deterministic decision proposal for the owned task without approving it', async () => {
    const ctx = new Context()
    const proposal = { decisionEventId: 'd7cae21f-1f1a-4d64-9abe-8a08d83f5799', type: 'decision.proposed' as const,
      decisionVersion: 1, status: 'ready', synthetic: false, capturedAt: '2026-12-17T00:00:00.000Z',
      blockers: [], calculation: { proposedQuantity: 12 }, reviewRequired: true as const }
    const account = {
      getTenantForSession: vi.fn(async () => firstTenant),
      listCapabilitiesForSession: vi.fn(async () => ({ tenantId: firstTenant, capabilities: [], skills: [] })),
      proposeSupplyChainDecisionForSession: vi.fn(async () => proposal),
    }
    const registeredTools = new Map<string, { execute: (args: never, exec: never) => Promise<unknown> }>()
    const tools = { register: vi.fn((tool: { name: string; execute: (args: never, exec: never) => Promise<unknown> }) => {
      registeredTools.set(tool.name, tool)
      return () => {}
    }) }
    try {
      await ctx.plugin(SkillRegistry)
      ctx.provide('uouoAccount', account as never)
      ctx.provide('tools', tools as never)
      provideSessionQuery(ctx)
      await ctx.plugin(Uouowork)
      const tool = registeredTools.get('uouowork_supply_chain_decision')
      expect(tool).toBeDefined()
      const result = await tool!.execute({ task_id: 'task-1', record_id: 'record-1' } as never, {
        agent: { id: 'session-a' }, signal: new AbortController().signal,
      } as never)
      expect(result).toEqual(proposal)
      expect(proposal.reviewRequired).toBe(true)
      expect(account.proposeSupplyChainDecisionForSession).toHaveBeenCalledWith(
        'session-a', 'task-1', 'record-1', undefined, expect.any(AbortSignal),
      )
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('requests a Uouo-calculated transfer proposal and keeps it pending review', async () => {
    const ctx = new Context()
    const proposal = { record: { id: 'a4b760dd-e108-4253-aac9-f142b903a810', scenario: 'inventory_transfer' as const,
      sku: 'SKU-1', productId: '2e7a83d0-49d9-41cb-b8a5-27193a966ebc',
      variantId: '1fd1a42f-3609-4953-b024-da6a35f4cd99', siteCode: 'US', synthetic: false },
    facts: { sourceLocationId: 'WH-A', destinationLocationId: 'WH-B' },
    calculation: { status: 'ready', proposedQuantity: 18, unit: 'piece' },
    decision: { decisionEventId: 'd7cae21f-1f1a-4d64-9abe-8a08d83f5799', type: 'decision.proposed' as const,
      decisionVersion: 1, status: 'ready', synthetic: false, blockers: [], reviewRequired: true as const } }
    const account = {
      getTenantForSession: vi.fn(async () => firstTenant),
      listCapabilitiesForSession: vi.fn(async () => ({ tenantId: firstTenant, capabilities: [], skills: [] })),
      planSupplyChainTransferForSession: vi.fn(async () => proposal),
    }
    const registeredTools = new Map<string, { execute: (args: never, exec: never) => Promise<unknown> }>()
    const tools = { register: vi.fn((tool: { name: string; execute: (args: never, exec: never) => Promise<unknown> }) => {
      registeredTools.set(tool.name, tool)
      return () => {}
    }) }
    try {
      await ctx.plugin(SkillRegistry)
      ctx.provide('uouoAccount', account as never)
      ctx.provide('tools', tools as never)
      provideSessionQuery(ctx)
      await ctx.plugin(Uouowork)
      const tool = registeredTools.get('uouowork_supply_chain_transfer_plan')
      expect(tool).toBeDefined()
      const result = await tool!.execute({ task_id: 'task-1', sku: 'SKU-1', product_id: proposal.record.productId,
        variant_id: proposal.record.variantId, site_code: 'US', source_location_id: 'WH-A', destination_location_id: 'WH-B',
        target_cover_days: 14, source_safety_quantity: 0, destination_safety_quantity: 0 } as never, {
        agent: { id: 'session-a' }, callId: 'tool-call-123', signal: new AbortController().signal,
      } as never)
      expect(result).toEqual(proposal)
      expect(account.planSupplyChainTransferForSession).toHaveBeenCalledWith('session-a', 'task-1', {
        sku: 'SKU-1', productId: proposal.record.productId, variantId: proposal.record.variantId, siteCode: 'US',
        sourceLocationId: 'WH-A', destinationLocationId: 'WH-B', targetCoverDays: 14,
        sourceSafetyQuantity: 0, destinationSafetyQuantity: 0,
      }, 'tool-call-123', expect.any(AbortSignal))
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('exposes submit and reconciliation without exposing approval or draft preparation', async () => {
    const ctx = new Context()
    const result = { action: 'submit' as const, status: 'unknown', decisionEventId: 'd7cae21f-1f1a-4d64-9abe-8a08d83f5799',
      phase: 'submit' as const, idempotencyKey: 'a'.repeat(64), externalReference: null,
      occurredAt: '2026-12-17T00:00:00.000Z', reviewRequired: false as const }
    const account = {
      getTenantForSession: vi.fn(async () => firstTenant),
      listCapabilitiesForSession: vi.fn(async () => ({ tenantId: firstTenant, capabilities: [], skills: [] })),
      executeSupplyChainTransferForSession: vi.fn(async () => result),
    }
    const registeredTools = new Map<string, {
      name: string
      description: string
      parameters: Record<string, unknown>
      execute: (args: never, exec: never) => Promise<unknown>
    }>()
    const tools = { register: vi.fn((tool: {
      name: string
      description: string
      parameters: Record<string, unknown>
      execute: (args: never, exec: never) => Promise<unknown>
    }) => { registeredTools.set(tool.name, tool); return () => {} }) }
    try {
      await ctx.plugin(SkillRegistry)
      ctx.provide('uouoAccount', account as never)
      ctx.provide('tools', tools as never)
      provideSessionQuery(ctx)
      await ctx.plugin(Uouowork)
      const tool = registeredTools.get('uouowork_supply_chain_transfer_execute')
      expect(tool?.description).toContain('cannot create a draft, approve, or repeat a submission')
      expect(tool?.parameters).not.toHaveProperty('confirm_draft')
      expect(tool?.parameters).not.toHaveProperty('approved')
      const executed = await tool!.execute({ action: 'submit', task_id: 'task-1', record_id: 'record-1',
        connector_id: 'warehouse', decision_event_id: result.decisionEventId } as never, {
        agent: { id: 'session-a' }, callId: 'tool-call-submit', signal: new AbortController().signal,
      } as never)
      expect(executed).toEqual(result)
      expect(account.executeSupplyChainTransferForSession).toHaveBeenCalledWith('session-a', 'task-1', 'record-1', {
        action: 'submit', connectorId: 'warehouse', decisionEventId: result.decisionEventId,
      }, 'tool-call-submit', expect.any(AbortSignal))
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('executes procurement only through Uouo Work approved submit or reconcile', async () => {
    const ctx = new Context()
    const result = { action: 'submit' as const, status: 'requested', decisionEventId: 'd7cae21f-1f1a-4d64-9abe-8a08d83f5799',
      phase: 'submit' as const, idempotencyKey: 'a'.repeat(64), externalReference: null,
      occurredAt: '2026-12-17T00:00:00.000Z', reviewRequired: false as const }
    const account = {
      getTenantForSession: vi.fn(async () => firstTenant),
      listCapabilitiesForSession: vi.fn(async () => ({ tenantId: firstTenant, capabilities: [], skills: [] })),
      executeSupplyChainProcurementForSession: vi.fn(async () => result),
    }
    const registeredTools = new Map<string, {
      name: string
      description: string
      parameters: Record<string, unknown>
      execute: (args: never, exec: never) => Promise<unknown>
    }>()
    const tools = { register: vi.fn((tool: {
      name: string
      description: string
      parameters: Record<string, unknown>
      execute: (args: never, exec: never) => Promise<unknown>
    }) => { registeredTools.set(tool.name, tool); return () => {} }) }
    try {
      await ctx.plugin(SkillRegistry)
      ctx.provide('uouoAccount', account as never)
      ctx.provide('tools', tools as never)
      provideSessionQuery(ctx)
      await ctx.plugin(Uouowork)
      const tool = registeredTools.get('uouowork_supply_chain_procurement_execute')
      expect(tool?.description).toContain('cannot create a draft, approve, or repeat a submission')
      const executed = await tool!.execute({ action: 'submit', task_id: 'task-1', record_id: 'record-1',
        connector_id: 'erp', decision_event_id: result.decisionEventId } as never, {
        agent: { id: 'session-a' }, callId: 'procurement-submit-call', signal: new AbortController().signal,
      } as never)
      expect(executed).toEqual(result)
      expect(account.executeSupplyChainProcurementForSession).toHaveBeenCalledWith('session-a', 'task-1', 'record-1', {
        action: 'submit', connectorId: 'erp', decisionEventId: result.decisionEventId,
      }, 'procurement-submit-call', expect.any(AbortSignal))
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('reports only a user-confirmed completed manual action for pending review', async () => {
    const ctx = new Context()
    const receipt = { receiptId: 'a4b760dd-e108-4253-aac9-f142b903a810',
      decisionEventId: 'd7cae21f-1f1a-4d64-9abe-8a08d83f5799', actionType: 'purchase_order_reported' as const,
      externalReference: 'PO-1001', reviewStatus: 'pending_review' as const,
      occurredAt: '2026-12-17T00:00:00.000Z', reviewRequired: true as const }
    const account = {
      getTenantForSession: vi.fn(async () => firstTenant),
      listCapabilitiesForSession: vi.fn(async () => ({ tenantId: firstTenant, capabilities: [], skills: [] })),
      reportSupplyChainExecutionReceiptForSession: vi.fn(async () => receipt),
    }
    const registeredTools = new Map<string, { execute: (args: never, exec: never) => Promise<unknown> }>()
    const tools = { register: vi.fn((tool: { name: string; execute: (args: never, exec: never) => Promise<unknown> }) => {
      registeredTools.set(tool.name, tool)
      return () => {}
    }) }
    try {
      await ctx.plugin(SkillRegistry)
      ctx.provide('uouoAccount', account as never)
      ctx.provide('tools', tools as never)
      provideSessionQuery(ctx)
      await ctx.plugin(Uouowork)
      const tool = registeredTools.get('uouowork_supply_chain_receipt_report')
      expect(tool).toBeDefined()
      const result = await tool!.execute({ task_id: 'task-1', record_id: 'record-1',
        decision_event_id: receipt.decisionEventId, action_type: receipt.actionType,
        external_reference: receipt.externalReference, evidence_reference: 'user://evidence-1',
        note: 'User reports that the approved purchase order was entered.' } as never, {
        agent: { id: 'session-a' }, callId: 'receipt-report-call', signal: new AbortController().signal,
      } as never)
      expect(result).toEqual(receipt)
      expect(account.reportSupplyChainExecutionReceiptForSession).toHaveBeenCalledWith('session-a', 'task-1', 'record-1', {
        decisionEventId: receipt.decisionEventId, actionType: receipt.actionType,
        externalReference: receipt.externalReference, evidenceReference: 'user://evidence-1',
        note: 'User reports that the approved purchase order was entered.',
      }, 'receipt-report-call', expect.any(AbortSignal))
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('uses the saved Uouo supplier choice to request a review-required procurement proposal', async () => {
    const ctx = new Context()
    const proposal = { record: { id: 'a4b760dd-e108-4253-aac9-f142b903a810', scenario: 'procurement' as const,
      sku: 'SKU-1', productId: '2e7a83d0-49d9-41cb-b8a5-27193a966ebc',
      variantId: '1fd1a42f-3609-4953-b024-da6a35f4cd99', siteCode: 'US', synthetic: false },
    decision: { decisionEventId: 'd7cae21f-1f1a-4d64-9abe-8a08d83f5799', type: 'decision.proposed' as const,
      decisionVersion: 1, status: 'ready', synthetic: false, blockers: [], reviewRequired: true as const },
    source: { recordId: 'b4b760dd-e108-4253-aac9-f142b903a811', decisionEventId: 'c4b760dd-e108-4253-aac9-f142b903a812' },
    quantity: { value: 12, unit: 'piece' }, quantityBasis: 'without_inbound' as const,
    supplier: { id: 'e4b760dd-e108-4253-aac9-f142b903a813', name: 'Supplier A' } }
    const account = {
      getTenantForSession: vi.fn(async () => firstTenant),
      listCapabilitiesForSession: vi.fn(async () => ({ tenantId: firstTenant, capabilities: [], skills: [] })),
      planSupplyChainProcurementForSession: vi.fn(async () => proposal),
    }
    const registeredTools = new Map<string, { execute: (args: never, exec: never) => Promise<unknown> }>()
    const tools = { register: vi.fn((tool: { name: string; execute: (args: never, exec: never) => Promise<unknown> }) => {
      registeredTools.set(tool.name, tool)
      return () => {}
    }) }
    try {
      await ctx.plugin(SkillRegistry)
      ctx.provide('uouoAccount', account as never)
      ctx.provide('tools', tools as never)
      provideSessionQuery(ctx)
      await ctx.plugin(Uouowork)
      const tool = registeredTools.get('uouowork_supply_chain_procurement_plan')
      expect(tool).toBeDefined()
      const result = await tool!.execute({ task_id: 'task-1', source_record_id: proposal.source.recordId,
        source_decision_event_id: proposal.source.decisionEventId, quantity_basis: 'without_inbound' } as never, {
        agent: { id: 'session-a' }, callId: 'procurement-call-1', signal: new AbortController().signal,
      } as never)
      expect(result).toEqual(proposal)
      expect(account.planSupplyChainProcurementForSession).toHaveBeenCalledWith('session-a', 'task-1', {
        sourceRecordId: proposal.source.recordId, sourceDecisionEventId: proposal.source.decisionEventId,
        quantityBasis: 'without_inbound',
      }, 'procurement-call-1', expect.any(AbortSignal))
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
