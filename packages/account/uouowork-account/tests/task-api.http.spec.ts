import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { UouoWorkAccount } from '../src/index.ts'
import { taskMessageIdempotencyKey } from '../src/protocol.ts'
import type { UouoTenantId, UouoUserId } from '../src/types.ts'

const sessionId = brandString<SessionId>('8fa9dc4e-789e-4992-a053-ae2e96fa3e56')
const tenantId = brandString<UouoTenantId>('fa8d86f5-171f-48c9-b2f6-71d7c389a91b')
const userId = brandString<UouoUserId>('@buyer:uouo.work')
const taskId = 'f21b6008-aaf9-4f52-8ecb-d9bf49970e39'
const recordId = 'a4b760dd-e108-4253-aac9-f142b903a810'
const decisionEventId = 'd7cae21f-1f1a-4d64-9abe-8a08d83f5799'
const sessionToken = 'host-only-platform-bearer'
const uouoOrigin = 'https://dev.uouo.work'

afterEach(() => vi.unstubAllGlobals())

function accountClient() {
  const session = { token: sessionToken, expiresAt: Date.now() + 60_000, user: {
    id: userId, email: 'buyer@example.invalid', name: 'Buyer',
  } }
  const account = Object.create(UouoWorkAccount.prototype) as UouoWorkAccount
  const tenantForSession = vi.fn(async (requestedSessionId: SessionId) => {
    expect(requestedSessionId).toBe(sessionId)
    return tenantId
  })
  Object.defineProperties(account, {
    session: { value: session, writable: true },
    origin: { value: uouoOrigin },
    apiPathPrefix: { value: '/platform-api' },
    requestTimeout: { value: 30_000 },
    activeCalls: { value: new Set<AbortController>() },
    lifetime: { value: new AbortController() },
    requireSession: { value: () => session },
    getTenantForSession: { value: tenantForSession },
    withSessionAccount: { value: (_sessionId: SessionId, run: () => Promise<unknown>) => run() },
  })
  return { account, tenantForSession }
}

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify({ success: true, data }), {
    headers: { 'content-type': 'application/json' },
  })
}

function apiResponse(data: unknown): Response {
  return new Response(JSON.stringify({ code: 0, message: 'success', data }), {
    headers: { 'content-type': 'application/json' },
  })
}

function installFetch(handler: (url: URL, init: RequestInit) => Promise<Response>) {
  const calls: Array<{ url: URL; init: RequestInit }> = []
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = input instanceof URL ? input : new URL(input instanceof Request ? input.url : input)
    calls.push({ url, init })
    return handler(url, init)
  })
  vi.stubGlobal('fetch', fetchMock)
  return { calls, fetchMock }
}

function requestBody(init: RequestInit): Record<string, unknown> {
  if (typeof init.body !== 'string') throw new Error('Expected a JSON string request body')
  return JSON.parse(init.body) as Record<string, unknown>
}

function taskResponse(status: 'draft' | 'waiting_approval', domain = 'message') {
  return {
    task_id: taskId, title: 'Inventory review', status,
    created_at: '2026-12-17T00:00:00.000Z', updated_at: '2026-12-17T00:01:00.000Z', domain,
    ...(status === 'waiting_approval' ? {
      plan: { version: 1, status: 'proposed', step_count: 1 }, run_status: 'waiting_approval',
      approval: { status: 'pending', scope: 'plan' },
    } : {}),
  }
}

describe('Uouo Work Task HTTP client', () => {
  it('loads the tenant catalog and invokes executable schedule, workflow, product, and partner reads', async () => {
    const { account, tenantForSession } = accountClient()
    const capabilityIds = [
      'business.schedules.search', 'business.workflows.search', 'business.products.search', 'business.partners.search',
      'product.external.search', 'customer.external.search', 'supplier.external.search',
      'calendar.conflicts.read',
    ] as const
    const capabilityResults = {
      'business.schedules.search': { total: 1, limit: 10, offset: 0,
        queryContext: { asOf: '2026-12-17T00:00:00.000Z', timezone: 'Asia/Shanghai' },
        records: [{ scheduleId: 'a4b760dd-e108-4253-aac9-f142b903a810', title: 'Supply review', scheduleType: 'meeting',
          startsAt: '2026-12-18T09:00:00.000Z', endsAt: '2026-12-18T10:00:00.000Z', timezone: 'Asia/Shanghai',
          partnerId: null, partnerName: null, status: 'scheduled', participantCount: 2,
          updatedAt: '2026-12-17T00:00:00.000Z' }] },
      'business.workflows.search': { total: 1, limit: 10, offset: 0,
        records: [{ templateId: 7, name: 'Supplier onboarding', description: 'Review supplier documents',
          objectModel: 'platform.partner', scope: 'tenant', status: 'active', version: 2 }] },
      'business.products.search': { total: 1, limit: 10, offset: 0,
        records: [{ id: recordId, code: 'SKU-ACME', name: 'Industrial valve', kind: 'goods',
          specification: 'DN50', sku: 'SKU-ACME-01', unit: 'Each' }] },
      'business.partners.search': { total: 1, limit: 10, offset: 0,
        records: [{ id: recordId, name: 'Acme Supply', code: 'ACME', roles: ['supplier'], status: 'active' }] },
      'product.external.search': { total: 1, records: [{ id: 31, name: 'Industrial valve', defaultCode: 'VALVE-31',
        barcode: '00112233', unitId: 2, unitName: 'Units', active: true, saleOk: true, purchaseOk: true,
        listPrice: 14.5, updatedAt: '2026-12-17T00:00:00.000Z' }] },
      'customer.external.search': { total: 1, records: [{ id: 42, name: 'Northstar', displayName: 'Northstar Supply Inc.',
        email: 'buyer@example.invalid', phone: '+1-202-555-0101', mobile: '', isCompany: true }] },
      'supplier.external.search': { total: 1, records: [{ id: 43, name: 'Northstar Supply', displayName: 'Northstar Supply Inc.',
        email: 'supplier@example.invalid', phone: '+1-202-555-0102', mobile: '', isCompany: true }] },
      'calendar.conflicts.read': { conflicts: [{ startsAt: '2026-12-18T09:00:00.000Z',
        endsAt: '2026-12-18T09:30:00.000Z', allDay: false }] },
    }
    const capabilityCatalog = { tenantId, capabilities: capabilityIds.map(id => ({
      id,
      version: '1',
      purpose: `Search ${id}`,
      sideEffect: 'read_only',
      confirmationPolicy: 'none',
      requiredPermissions: id === 'product.external.search' ? ['product.read']
        : id === 'customer.external.search' || id === 'supplier.external.search' ? ['partner.view_all']
          : id === 'calendar.conflicts.read' ? ['calendar.read'] : [],
      providerTypes: id.endsWith('.external.search') || id === 'calendar.conflicts.read' ? ['connector'] : ['internal'],
      executable: true,
      tenantScope: 'tenant_member',
      objectScope: id.endsWith('.external.search') ? 'tenant_catalog' : 'tenant records',
      requiresConfirmation: false,
      inputSchema: id === 'calendar.conflicts.read'
        ? { partnerId: { type: 'string' }, startsAt: { type: 'string' }, endsAt: { type: 'string' } }
        : { query: { type: 'string' } },
    })), skills: [],
    }
    const inputs = {
      'business.schedules.search': { query: 'supply review', period: 'upcoming', limit: 10, offset: 0 },
      'business.workflows.search': { query: 'supplier onboarding', limit: 10, offset: 0 },
      'business.products.search': { query: 'industrial valve', limit: 10, offset: 0 },
      'business.partners.search': { query: 'Acme Supply', role: 'supplier', limit: 10, offset: 0 },
      'product.external.search': { query: 'industrial valve', purpose: 'purchase', limit: 10, offset: 0 },
      'customer.external.search': { query: 'Northstar', limit: 10, offset: 0 },
      'supplier.external.search': { query: 'Northstar Supply', limit: 10, offset: 0 },
      'calendar.conflicts.read': { partnerId: recordId, startsAt: '2026-12-18T08:00:00.000Z', endsAt: '2026-12-18T10:00:00.000Z' },
    }
    const { calls } = installFetch(async (url, init) => {
      if (url.pathname.endsWith('/capabilities') && init.method === 'GET') return jsonResponse(capabilityCatalog)
      const capabilityId = capabilityIds.find(id => url.pathname.endsWith(`/capabilities/${id}/execute`))
      if (capabilityId !== undefined && init.method === 'POST') return jsonResponse(capabilityResults[capabilityId])
      throw new Error(`Unexpected capability request: ${init.method ?? 'GET'} ${url.pathname}`)
    })

    const results = await Promise.all(capabilityIds.map(capabilityId =>
      account.invokeCapabilityForSession(sessionId, capabilityId, inputs[capabilityId])))

    expect(results.map(result => result.kind)).toEqual([
      'schedule-search', 'workflow-search', 'internal-product-search', 'partner-search',
      'external-product-search', 'external-contact-search', 'external-contact-search', 'calendar-conflicts',
    ])
    expect(results[0]).toMatchObject({ records: [{ title: 'Supply review' }] })
    expect(results[1]).toMatchObject({ records: [{ name: 'Supplier onboarding' }] })
    expect(results[2]).toMatchObject({ records: [{ name: 'Industrial valve', sku: 'SKU-ACME-01' }] })
    expect(results[3]).toMatchObject({ records: [{ name: 'Acme Supply', roles: ['supplier'] }] })
    expect(results[4]).toMatchObject({ records: [{ name: 'Industrial valve', purchaseOk: true }] })
    expect(results[5]).toMatchObject({ records: [{ displayName: 'Northstar Supply Inc.', email: 'buyer@example.invalid' }] })
    expect(results[6]).toMatchObject({ records: [{ displayName: 'Northstar Supply Inc.', email: 'supplier@example.invalid' }] })
    expect(results[7]).toMatchObject({ kind: 'calendar-conflicts', conflicts: [{ startsAt: '2026-12-18T09:00:00.000Z',
      endsAt: '2026-12-18T09:30:00.000Z', allDay: false }] })
    expect(tenantForSession).toHaveBeenCalledTimes(8)
    expect(calls).toHaveLength(16)
    const catalogRequests = calls.filter(call => call.url.pathname.endsWith('/capabilities'))
    const executeRequests = calls.filter(call => call.url.pathname.endsWith('/execute'))
    expect(catalogRequests).toHaveLength(8)
    expect(executeRequests).toHaveLength(8)
    for (const request of catalogRequests) {
      expect(request.url.href).toBe(`${uouoOrigin}/platform-api/api/v1/harness/tenants/${tenantId}/capabilities`)
      expect(new Headers(request.init.headers).get('authorization')).toBe(`Bearer ${sessionToken}`)
    }

    for (const capabilityId of capabilityIds) {
      const executeRequest = executeRequests.find(call => call.url.pathname.endsWith(`/capabilities/${capabilityId}/execute`))
      if (executeRequest === undefined) throw new Error('Expected a capability execution request')
      expect(executeRequest.url.href).toBe(`${uouoOrigin}/platform-api/api/v1/harness/tenants/${tenantId}/capabilities/${capabilityId}/execute`)
      expect(executeRequest.init.method).toBe('POST')
      const headers = new Headers(executeRequest.init.headers)
      expect(headers.get('authorization')).toBe(`Bearer ${sessionToken}`)
      expect(headers.get('content-type')).toBe('application/json')
      expect(requestBody(executeRequest.init)).toMatchObject({ session_id: sessionId, input: inputs[capabilityId] })
      expect(requestBody(executeRequest.init).request_id).toMatch(/^[0-9a-f-]{36}$/iu)
    }
  })

  it('hands off, continues, and reads status with the Session tenant and per-action approval policy', async () => {
    const { account, tenantForSession } = accountClient()
    const eventStream = (): Response => new Response(new ReadableStream({ start(controller) { controller.close() } }), {
      headers: { 'content-type': 'text/event-stream; charset=utf-8' },
    })
    const { calls } = installFetch(async (url, init) => {
      if (url.pathname.endsWith('/harness/tenants/' + tenantId + '/tasks') && init.method === 'POST') {
        return jsonResponse(taskResponse('draft'))
      }
      if (url.pathname.endsWith(`/agent/tasks/${taskId}/messages`) && init.method === 'POST') return eventStream()
      if (url.pathname.endsWith(`/harness/tenants/${tenantId}/tasks/${taskId}`) && init.method === undefined) {
        return jsonResponse(taskResponse('waiting_approval'))
      }
      throw new Error(`Unexpected Uouo request: ${init.method ?? 'GET'} ${url.pathname}`)
    })

    const handoff = await account.handoffTaskForSession(sessionId, {
      requestId: 'harness-call-create-task', domain: 'message', title: 'Inventory review', goal: 'Review stock updates',
    })
    const continued = await account.sendTaskMessageForSession(sessionId, {
      taskId, requestId: 'tool-call-continue-1', message: 'Search the joined inventory group for stock updates',
    })

    expect(handoff).toMatchObject({ taskId, status: 'draft', domain: 'message' })
    expect(continued).toMatchObject({ taskId, status: 'waiting_approval', runStatus: 'waiting_approval',
      plan: { version: 1, status: 'proposed', stepCount: 1 }, approval: { status: 'pending', scope: 'plan' } })
    expect(continued).not.toHaveProperty('goal')
    expect(tenantForSession).toHaveBeenCalledTimes(3)
    expect(calls).toHaveLength(3)

    const [handoffRequest, continueRequest, statusRequest] = calls
    if (handoffRequest === undefined || continueRequest === undefined || statusRequest === undefined) {
      throw new Error('Expected handoff, continue, and status requests')
    }
    expect(handoffRequest.url.href).toBe(`${uouoOrigin}/platform-api/api/v1/harness/tenants/${tenantId}/tasks`)
    expect(handoffRequest.init.method).toBe('POST')
    expect(new Headers(handoffRequest.init.headers).get('authorization')).toBe(`Bearer ${sessionToken}`)
    expect(requestBody(handoffRequest.init)).toEqual({ request_id: 'harness-call-create-task', domain: 'message',
      title: 'Inventory review', goal: 'Review stock updates' })

    expect(continueRequest.url.href).toBe(`${uouoOrigin}/platform-api/api/v1/agent/tasks/${taskId}/messages`)
    expect(continueRequest.init.method).toBe('POST')
    expect(continueRequest.init.redirect).toBe('error')
    const continueHeaders = new Headers(continueRequest.init.headers)
    expect(continueHeaders.get('authorization')).toBe(`Bearer ${sessionToken}`)
    expect(continueHeaders.get('x-tenant-id')).toBe(tenantId)
    expect(continueHeaders.get('content-type')).toBe('application/json')
    expect(requestBody(continueRequest.init)).toEqual({
      message: 'Search the joined inventory group for stock updates',
      idempotency_key: taskMessageIdempotencyKey(sessionId, taskId, 'tool-call-continue-1'),
      execution_mode: 'agent', execution_policy: 'request_approval',
    })

    expect(statusRequest.url.href).toBe(`${uouoOrigin}/platform-api/api/v1/harness/tenants/${tenantId}/tasks/${taskId}`)
    expect(new Headers(statusRequest.init.headers).get('authorization')).toBe(`Bearer ${sessionToken}`)
    expect(statusRequest.init.body).toBeUndefined()
  })

  it('reads approval and bounded activity from an idempotent handoff replay', async () => {
    const { account } = accountClient()
    let handoffCount = 0
    const advancedTask = {
      ...taskResponse('waiting_approval', 'supply_chain'),
      activity: {
        outcomes: [{ type: 'result_summary', summary: 'Purchase proposal is ready.', created_at: '2026-12-17T00:01:00.000Z' }],
        receipts: [{ system: 'Odoo', document_number: 'PO-123', status: 'draft', occurred_at: '2026-12-17T00:01:01.000Z' }],
      },
    }
    const { calls } = installFetch(async (url, init) => {
      if (url.pathname.endsWith(`/harness/tenants/${tenantId}/tasks`) && init.method === 'POST') {
        handoffCount += 1
        return jsonResponse(handoffCount === 1 ? taskResponse('draft', 'supply_chain') : advancedTask)
      }
      throw new Error(`Unexpected Uouo request: ${init.method ?? 'GET'} ${url.pathname}`)
    })
    const input = { requestId: 'harness-call-create-task', domain: 'supply_chain' as const,
      title: 'Inventory review', goal: 'Review stock updates' }

    const created = await account.handoffTaskForSession(sessionId, input)
    const replay = await account.handoffTaskForSession(sessionId, input)

    expect(created).toMatchObject({ taskId, status: 'draft', domain: 'supply_chain' })
    expect(replay).toMatchObject({ taskId, status: 'waiting_approval', runStatus: 'waiting_approval',
      plan: { version: 1, status: 'proposed', stepCount: 1 }, approval: { status: 'pending', scope: 'plan' },
      activity: {
        outcomes: [{ type: 'result_summary', summary: 'Purchase proposal is ready.', createdAt: '2026-12-17T00:01:00.000Z' }],
        receipts: [{ system: 'Odoo', documentNumber: 'PO-123', status: 'draft', occurredAt: '2026-12-17T00:01:01.000Z' }],
      } })
    expect(replay).not.toHaveProperty('goal')
    expect(calls).toHaveLength(2)
    const [createRequest, replayRequest] = calls
    if (createRequest === undefined || replayRequest === undefined) throw new Error('Expected two handoff requests')
    expect(requestBody(createRequest.init)).toEqual(requestBody(replayRequest.init))
  })

  it('uses the original transfer idempotency key when reconciling an unknown result', async () => {
    const { account } = accountClient()
    const originalIdempotencyKey = 'a'.repeat(64)
    const response = { action: 'reconcile', status: 'succeeded', decisionEventId, phase: 'submit',
      idempotencyKey: originalIdempotencyKey, externalReference: 'MOVE-1001',
      occurredAt: '2026-12-17T00:01:00.000Z', reviewRequired: false }
    const { calls } = installFetch(async () => apiResponse(response))

    const result = await account.executeSupplyChainTransferForSession(sessionId, taskId, recordId, {
      action: 'reconcile', connectorId: 'odoo-inventory', decisionEventId, idempotencyKey: originalIdempotencyKey,
    }, 'tool-call-reconcile-1')

    expect(result).toMatchObject({ action: 'reconcile', status: 'succeeded', idempotencyKey: originalIdempotencyKey })
    const request = calls[0]
    if (request === undefined) throw new Error('Expected one transfer reconciliation request')
    expect(request.url.href).toBe(`${uouoOrigin}/platform-api/api/v1/agent/tasks/${taskId}/supply-chain/records/${recordId}/transfer-execution`)
    expect(new Headers(request.init.headers).get('authorization')).toBe(`Bearer ${sessionToken}`)
    expect(new Headers(request.init.headers).get('x-tenant-id')).toBe(tenantId)
    expect(requestBody(request.init)).toEqual({ action: 'reconcile', connector_id: 'odoo-inventory',
      decision_event_id: decisionEventId, idempotency_key: originalIdempotencyKey })
  })

  it('sends scoped transfer planning after an earlier incomplete facts read through the existing Uouo Task API', async () => {
    const { account } = accountClient()
    const facts = { scenario: 'inventory_transfer', source: 'live_transfer_facts', synthetic: false,
      evaluatedAt: '2026-12-17T00:00:00.000Z',
      calculation: { status: 'waiting_for_data', blockers: ['SOURCE_INVENTORY_MISSING'] },
      decisionFreshness: { decisionEventId, matchesCurrentFacts: false },
      facts: { sourceLocationId: 'WH-A', destinationLocationId: 'WH-B' },
      approval: null, handoff: null, receipt: null }
    const proposal = {
      record: { id: recordId, scenario: 'inventory_transfer', sku: 'SKU-1',
        productId: '2e7a83d0-49d9-41cb-b8a5-27193a966ebc', variantId: '1fd1a42f-3609-4953-b024-da6a35f4cd99',
        siteCode: 'US', synthetic: false },
      facts: { sourceLocationId: 'WH-A', destinationLocationId: 'WH-B',
        sourceInventory: { sku: 'SKU-1', locationId: 'WH-A', measures: { available: { value: 120,
          unit: 'piece', observedAt: '2026-12-17T00:01:00.000Z', state: 'actual' } } } },
      calculation: { status: 'ready', proposedQuantity: 18, unit: 'piece' },
      decision: { decisionEventId, type: 'decision.proposed', decisionVersion: 1, status: 'ready',
        synthetic: false, blockers: [], reviewRequired: true },
    }
    const executionIdempotencyKey = createHash('sha256')
      .update(`${sessionId}:${taskId}:${recordId}:tool-call-submit-transfer`).digest('hex')
    const execution = { action: 'submit', status: 'unknown', decisionEventId, phase: 'submit',
      idempotencyKey: executionIdempotencyKey, externalReference: null,
      occurredAt: '2026-12-17T00:02:00.000Z', reviewRequired: false }
    const { calls } = installFetch(async url => apiResponse(url.pathname.endsWith('/transfer-execution')
      ? execution
      : url.pathname.endsWith('/facts') ? facts : proposal))

    const readFacts = await account.getSupplyChainFactsForSession(sessionId, taskId, recordId)

    const planned = await account.planSupplyChainTransferForSession(sessionId, taskId, {
      sku: 'SKU-1', productId: '2e7a83d0-49d9-41cb-b8a5-27193a966ebc',
      variantId: '1fd1a42f-3609-4953-b024-da6a35f4cd99', siteCode: 'US',
      sourceLocationId: 'WH-A', destinationLocationId: 'WH-B', targetCoverDays: 14,
      sourceSafetyQuantity: 8, destinationSafetyQuantity: 3,
    }, 'tool-call-plan-transfer')
    const executed = await account.executeSupplyChainTransferForSession(sessionId, taskId, recordId, {
      action: 'submit', connectorId: 'odoo-inventory', decisionEventId,
    }, 'tool-call-submit-transfer')

    expect(planned).toMatchObject({ record: { id: recordId }, calculation: { proposedQuantity: 18 },
      facts: { sourceInventory: { measures: { available: { value: 120, observedAt: '2026-12-17T00:01:00.000Z' } } } },
      decision: { decisionEventId, reviewRequired: true } })
    expect(readFacts).toMatchObject({ scenario: 'inventory_transfer', synthetic: false, evaluatedAt: facts.evaluatedAt,
      calculation: { status: 'waiting_for_data', blockers: ['SOURCE_INVENTORY_MISSING'] },
      decisionFreshness: { decisionEventId, matchesCurrentFacts: false } })
    expect(executed).toMatchObject({ action: 'submit', status: 'unknown', decisionEventId,
      idempotencyKey: executionIdempotencyKey, externalReference: null, reviewRequired: false })
    expect(calls).toHaveLength(3)

    const [factsRequest, planRequest, executeRequest] = calls
    if (factsRequest === undefined || planRequest === undefined || executeRequest === undefined) {
      throw new Error('Expected facts, plan, and execution requests')
    }
    expect(factsRequest.url.href).toBe(`${uouoOrigin}/platform-api/api/v1/agent/tasks/${taskId}/supply-chain/records/${recordId}/facts`)
    expect(factsRequest.init.method).toBeUndefined()
    expect(factsRequest.init.body).toBeUndefined()
    expect(new Headers(factsRequest.init.headers).get('authorization')).toBe(`Bearer ${sessionToken}`)
    expect(new Headers(factsRequest.init.headers).get('x-tenant-id')).toBe(tenantId)

    expect(planRequest.url.href).toBe(`${uouoOrigin}/platform-api/api/v1/agent/tasks/${taskId}/supply-chain/transfers/plan`)
    expect(new Headers(planRequest.init.headers).get('authorization')).toBe(`Bearer ${sessionToken}`)
    expect(new Headers(planRequest.init.headers).get('x-tenant-id')).toBe(tenantId)
    const planIdempotencyKey = createHash('sha256').update(`${sessionId}:${taskId}:tool-call-plan-transfer`).digest('hex')
    expect(requestBody(planRequest.init)).toEqual({ sku: 'SKU-1', product_id: '2e7a83d0-49d9-41cb-b8a5-27193a966ebc',
      variant_id: '1fd1a42f-3609-4953-b024-da6a35f4cd99', site_code: 'US', source_location_id: 'WH-A',
      destination_location_id: 'WH-B', target_cover_days: 14, source_safety_quantity: 8,
      destination_safety_quantity: 3, idempotency_key: planIdempotencyKey })

    expect(executeRequest.url.href).toBe(`${uouoOrigin}/platform-api/api/v1/agent/tasks/${taskId}/supply-chain/records/${recordId}/transfer-execution`)
    expect(new Headers(executeRequest.init.headers).get('authorization')).toBe(`Bearer ${sessionToken}`)
    expect(new Headers(executeRequest.init.headers).get('x-tenant-id')).toBe(tenantId)
    expect(requestBody(executeRequest.init)).toEqual({ action: 'submit', connector_id: 'odoo-inventory',
      decision_event_id: decisionEventId, idempotency_key: executionIdempotencyKey })
  })

  it('reads a recorded procurement plan through the facts route without claiming current inventory', async () => {
    const { account, tenantForSession } = accountClient()
    const procurementFacts = {
      scenario: 'procurement', source: 'recorded_procurement_plan', synthetic: false,
      plan: { sku: 'SKU-1', locationId: 'WH-1', supplierPartnerId: 'supplier-1',
        quantity: { value: 12, unit: 'piece' }, quantityBasis: 'without_inbound',
        sourceRecordId: 'db614940-41b0-4869-975b-fd6c6c4ea380', sourceDecisionEventId: decisionEventId },
      sourceDecision: { eventId: decisionEventId, status: 'ready', decisionVersion: 3,
        freshness: 'recorded_not_revalidated' },
      approval: { workflowInstanceId: 42, decisionEventId, workflowStatus: 'completed', approved: true },
      handoff: null, receipt: { status: 'succeeded', phase: 'submit', externalReference: 'PO-123',
        occurredAt: '2026-12-17T00:01:00.000Z', reviewStatus: null },
      currentInventoryIncluded: false,
    }
    const { calls } = installFetch(async (url) => {
      if (url.pathname.endsWith('/facts')) return apiResponse(procurementFacts)
      throw new Error(`Unexpected procurement request: ${url.pathname}`)
    })

    const result = await account.getSupplyChainFactsForSession(sessionId, taskId, recordId)

    expect(result).toEqual(procurementFacts)
    expect(tenantForSession).toHaveBeenCalledOnce()
    expect(calls).toHaveLength(1)
    const request = calls[0]
    if (request === undefined) throw new Error('Expected one procurement facts request')
    expect(request.url.href).toBe(`${uouoOrigin}/platform-api/api/v1/agent/tasks/${taskId}/supply-chain/records/${recordId}/facts`)
    expect(request.init.method).toBeUndefined()
    expect(request.init.body).toBeUndefined()
    const headers = new Headers(request.init.headers)
    expect(headers.get('authorization')).toBe(`Bearer ${sessionToken}`)
    expect(headers.get('x-tenant-id')).toBe(tenantId)
  })

  it('rejects transfer reconciliation without the original key before sending a request', async () => {
    const { account } = accountClient()
    const { fetchMock } = installFetch(async () => jsonResponse({}))

    await expect(account.executeSupplyChainTransferForSession(sessionId, taskId, recordId, {
      action: 'reconcile', connectorId: 'odoo-inventory', decisionEventId,
    }, 'tool-call-reconcile-2')).rejects.toMatchObject({ code: 'UOUO_REQUEST_INVALID' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects private fields in a task response before exposing the summary', async () => {
    const { account } = accountClient()
    const { fetchMock } = installFetch(async () => jsonResponse({ ...taskResponse('draft'), goal: 'private task text' }))

    await expect(account.handoffTaskForSession(sessionId, {
      requestId: 'harness-call-private-response', domain: 'message', goal: 'Review stock updates',
    })).rejects.toMatchObject({ code: 'UOUO_RESPONSE_INVALID' })
    expect(fetchMock).toHaveBeenCalledOnce()
  })
})
