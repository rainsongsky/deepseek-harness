import { describe, expect, it, vi } from 'vitest'
import {
  discardTaskMessageEventStream, parseCapabilityResult, supplyChainDecisionEnvelopeSchema, supplyChainFactsEnvelopeSchema,
  supplyChainRecordsEnvelopeSchema, supplyChainTransferProposalEnvelopeSchema, supplyChainTransferExecutionEnvelopeSchema,
  supplyChainRecordCreateEnvelopeSchema,
  supplyChainProcurementProposalEnvelopeSchema, supplyChainProcurementExecutionEnvelopeSchema,
  supplyChainExecutionReceiptEnvelopeSchema,
  taskHandoffEnvelopeSchema, taskMessageIdempotencyKey,
} from '../src/protocol.ts'

describe('Uouo Work Task message stream', () => {
  it('validates bounded creation and idempotent reuse of a task-linked replenishment record', () => {
    const response = { code: 0, message: 'success', data: { created: true, record: {
      id: 'a4b760dd-e108-4253-aac9-f142b903a810', scenario: 'inventory_replenishment', title: 'Stock review', sku: 'SKU-1',
      productId: '2e7a83d0-49d9-41cb-b8a5-27193a966ebc', variantId: '1fd1a42f-3609-4953-b024-da6a35f4cd99',
      siteCode: 'US', locationId: 'WH-1', synthetic: false, source: { kind: 'user_input' },
      createdAt: '2026-12-17T00:00:00.000Z', updatedAt: '2026-12-17T00:00:00.000Z',
    } } }
    expect(supplyChainRecordCreateEnvelopeSchema.parse(response).data.record).toMatchObject({ sku: 'SKU-1', synthetic: false })
    expect(supplyChainRecordCreateEnvelopeSchema.safeParse({ ...response,
      data: { ...response.data, record: { ...response.data.record, ownerId: '@private:uouo.work' } },
    }).success).toBe(false)
  })

  it('parses only the registered schedule summary fields', () => {
    const result = { total: 1, limit: 10, offset: 0, queryContext: { asOf: '2026-12-17T00:00:00.000Z', timezone: 'Asia/Shanghai' },
      records: [{ scheduleId: 'a4b760dd-e108-4253-aac9-f142b903a810', title: 'Supply review', scheduleType: 'meeting',
        startsAt: '2026-12-18T09:00:00.000Z', endsAt: '2026-12-18T10:00:00.000Z', timezone: 'Asia/Shanghai',
        partnerId: null, partnerName: null, status: 'scheduled', participantCount: 2, updatedAt: '2026-12-17T00:00:00.000Z' }] }
    expect(parseCapabilityResult('business.schedules.search', result)).toMatchObject({
      kind: 'schedule-search', total: 1, records: [{ title: 'Supply review', participantCount: 2 }],
    })
    expect(() => parseCapabilityResult('business.schedules.search', { ...result, records: [{ ...result.records[0], privateNotes: 'secret' }] }))
      .toThrow('Uouo Work returned an invalid capability result.')
  })

  it('parses schedule date-range queryContext with occurrence fields', () => {
    const result = {
      total: 1, limit: 20, offset: 0,
      queryContext: { asOf: '2026-12-26T11:58:06.048Z', timezone: 'Asia/Shanghai', startDate: '2026-12-28', endDate: '2027-01-03' },
      records: [{ scheduleId: 'f931d020-f1d0-42bd-baed-b2e0a1cae5e2', title: '周一早会', scheduleType: 'meeting',
        startsAt: '2026-12-28T01:30:00.000Z', endsAt: '2026-12-28T02:30:00.000Z', timezone: 'Asia/Shanghai',
        partnerId: null, partnerName: null, status: 'scheduled', participantCount: 3, updatedAt: '2026-12-25T07:58:52.164Z',
        occurrenceDate: '2026-12-28', localStartsAt: '2026-12-28T09:30:00', localEndsAt: '2026-12-28T10:30:00' }],
    }
    expect(parseCapabilityResult('uouowork.schedule.search', result)).toMatchObject({
      capabilityId: 'uouowork.schedule.search', kind: 'schedule-search', total: 1,
      queryContext: { asOf: '2026-12-26T11:58:06.048Z', timezone: 'Asia/Shanghai', startDate: '2026-12-28', endDate: '2027-01-03' },
      records: [{ title: '周一早会', occurrenceDate: '2026-12-28', localStartsAt: '2026-12-28T09:30:00' }],
    })
    expect(() => parseCapabilityResult('uouowork.schedule.search', {
      ...result, queryContext: { ...result.queryContext, startDate: '2026/12/28' },
    })).toThrow('Uouo Work returned an invalid capability result.')
  })

  it('parses only bounded calendar busy intervals', () => {
    const result = { conflicts: [{ startsAt: '2026-12-18T09:00:00.000Z', endsAt: '2026-12-18T09:30:00.000Z', allDay: false }] }
    expect(parseCapabilityResult('calendar.conflicts.read', result)).toMatchObject({
      kind: 'calendar-conflicts', conflicts: result.conflicts,
    })
    expect(() => parseCapabilityResult('calendar.conflicts.read', {
      conflicts: [{ ...result.conflicts[0], title: 'Private meeting' }],
    })).toThrow('Uouo Work returned an invalid capability result.')
    expect(() => parseCapabilityResult('calendar.conflicts.read', {
      conflicts: Array.from({ length: 501 }, () => result.conflicts[0]),
    })).toThrow('Uouo Work returned an invalid capability result.')
  })

  it('parses only the actor-authorized internal partner summary fields', () => {
    const result = { total: 1, limit: 10, offset: 0, records: [{ id: 'b4b760dd-e108-4253-aac9-f142b903a811',
      name: 'Acme Supply', code: 'ACME', roles: ['supplier'], status: 'active' }] }
    expect(parseCapabilityResult('business.partners.search', result)).toMatchObject({
      kind: 'partner-search', records: [{ name: 'Acme Supply', roles: ['supplier'] }],
    })
    expect(() => parseCapabilityResult('business.partners.search', { ...result, records: [{ ...result.records[0], ownerMatrixUserId: '@member:uouo.work' }] }))
      .toThrow('Uouo Work returned an invalid capability result.')
  })

  it('parses only the registered workflow template summary fields', () => {
    const result = { total: 1, limit: 10, offset: 0, records: [{ templateId: 7, name: 'Supplier onboarding',
      description: 'Review supplier documents', objectModel: 'platform.partner', scope: 'tenant', status: 'active', version: 2 }] }
    expect(parseCapabilityResult('business.workflows.search', result)).toMatchObject({
      kind: 'workflow-search', records: [{ templateId: 7, name: 'Supplier onboarding' }],
    })
    expect(() => parseCapabilityResult('business.workflows.search', { ...result, records: [{ ...result.records[0], approvalSecret: 'private' }] }))
      .toThrow('Uouo Work returned an invalid capability result.')
  })

  it('parses only the registered internal product summary fields', () => {
    const result = { total: 1, limit: 10, offset: 0, records: [{ id: 'c4b760dd-e108-4253-aac9-f142b903a812',
      code: 'SKU-ACME', name: 'Industrial valve', kind: 'goods', specification: 'DN50', sku: 'SKU-ACME-01', unit: 'Each' }] }
    expect(parseCapabilityResult('business.products.search', result)).toMatchObject({
      kind: 'internal-product-search', records: [{ name: 'Industrial valve', sku: 'SKU-ACME-01' }],
    })
    expect(() => parseCapabilityResult('business.products.search', { ...result, records: [{ ...result.records[0], cost: 12 }] }))
      .toThrow('Uouo Work returned an invalid capability result.')
  })

  it('validates and discards Agent event frames without returning them to the caller', async () => {
    const cancel = vi.fn(async () => undefined)
    const response = new Response(new ReadableStream({ cancel }), {
      headers: { 'content-type': 'text/event-stream; charset=utf-8' },
    })
    await expect(discardTaskMessageEventStream(response)).resolves.toBe(true)
    expect(cancel).toHaveBeenCalledOnce()
  })

  it('rejects a JSON response that cannot represent the Agent event stream', async () => {
    await expect(discardTaskMessageEventStream(new Response('{}', {
      headers: { 'content-type': 'application/json' },
    }))).resolves.toBe(false)
  })

  it('derives a stable bounded idempotency key scoped to Session and Task', () => {
    const first = taskMessageIdempotencyKey('session-long-id', 'f21b6008-aaf9-4f52-8ecb-d9bf49970e39', 'tool-call-1')
    expect(taskMessageIdempotencyKey('session-long-id', 'f21b6008-aaf9-4f52-8ecb-d9bf49970e39', 'tool-call-1')).toBe(first)
    expect(first).toHaveLength(72)
    expect(taskMessageIdempotencyKey('another-session', 'f21b6008-aaf9-4f52-8ecb-d9bf49970e39', 'tool-call-1')).not.toBe(first)
  })

  it('validates the replenishment facts projection and preserves synthetic and freshness state', () => {
    const envelope = { code: 0, message: 'success', data: { scenario: 'inventory_replenishment' as const,
      source: 'live_replenishment_facts' as const, supplyChain: { available: null }, synthetic: false,
      calculation: { status: 'waiting_for_data', blockers: ['missing_demand'] }, sandboxScenario: null,
      syntheticReservation: null, decisionFreshness: { decisionEventId: 'event-1', matchesCurrentFacts: false } } }
    expect(supplyChainFactsEnvelopeSchema.parse(envelope).data).toMatchObject({ synthetic: false,
      calculation: { status: 'waiting_for_data' }, decisionFreshness: { matchesCurrentFacts: false } })
    expect(supplyChainFactsEnvelopeSchema.safeParse({ ...envelope, data: { ...envelope.data, synthetic: 'false' } }).success).toBe(false)
  })

  it('validates transfer and procurement facts with explicit source classification', () => {
    const transfer = { code: 0 as const, message: 'success', data: {
      scenario: 'inventory_transfer' as const, source: 'live_transfer_facts' as const,
      synthetic: false, evaluatedAt: '2026-12-17T00:00:00.000Z',
      calculation: { status: 'waiting_for_data', blockers: ['SOURCE_INVENTORY_MISSING'] },
      decisionFreshness: { decisionEventId: 'decision-1', matchesCurrentFacts: false },
      facts: { sourceLocationId: 'WH-1', destinationLocationId: 'WH-2' },
      approval: null, handoff: null, receipt: null,
    } }
    expect(supplyChainFactsEnvelopeSchema.parse(transfer).data).toMatchObject({ scenario: 'inventory_transfer',
      source: 'live_transfer_facts', evaluatedAt: '2026-12-17T00:00:00.000Z', calculation: { status: 'waiting_for_data' } })
    expect(supplyChainFactsEnvelopeSchema.safeParse({ ...transfer, data: { ...transfer.data, evaluatedAt: undefined } }).success)
      .toBe(false)
    const procurement = { code: 0 as const, message: 'success', data: { scenario: 'procurement' as const,
      source: 'recorded_procurement_plan' as const, synthetic: false,
      plan: { quantity: { value: 12, unit: 'piece' }, sku: 'SKU-1', locationId: 'WH-1', supplierPartnerId: null },
      sourceDecision: { eventId: 'decision-1', status: 'ready', decisionVersion: 2, freshness: 'recorded_not_revalidated' as const },
      approval: null, handoff: { mode: 'manual_handoff', status: 'created', occurredAt: '2026-12-17T00:00:00.000Z' },
      receipt: { status: 'reported', phase: 'manual' as const, externalReference: 'PO-123',
        occurredAt: '2026-12-17T00:00:00.000Z', reviewStatus: 'pending_review' as const }, currentInventoryIncluded: false } }
    expect(supplyChainFactsEnvelopeSchema.parse(procurement).data).toMatchObject({ scenario: 'procurement',
      source: 'recorded_procurement_plan', currentInventoryIncluded: false,
      sourceDecision: { eventId: 'decision-1', freshness: 'recorded_not_revalidated' },
      handoff: { mode: 'manual_handoff', status: 'created' }, receipt: { externalReference: 'PO-123', reviewStatus: 'pending_review' } })
    expect(supplyChainFactsEnvelopeSchema.safeParse({ ...procurement, data: { ...procurement.data,
      receipt: { ...procurement.data.receipt, note: 'private reviewer note' },
    } }).success).toBe(false)
    expect(supplyChainFactsEnvelopeSchema.safeParse({ ...procurement,
      data: { ...procurement.data, privateEvents: [{ message: 'must not pass through' }] },
    }).success).toBe(false)
    expect(supplyChainFactsEnvelopeSchema.safeParse({ ...procurement,
      data: { ...procurement.data, currentInventoryIncluded: true },
    }).success).toBe(false)
  })

  it('accepts only the bounded, review-required supply-chain decision response', () => {
    const proposal = { code: 0 as const, message: 'success', data: {
      decisionEventId: 'd7cae21f-1f1a-4d64-9abe-8a08d83f5799', type: 'decision.proposed' as const,
      decisionVersion: 1, status: 'ready', synthetic: false, capturedAt: '2026-12-17T00:00:00.000Z',
      blockers: [], calculation: { proposedQuantity: 12 }, reviewRequired: true as const,
    } }
    expect(supplyChainDecisionEnvelopeSchema.parse(proposal).data).toMatchObject({ reviewRequired: true, decisionVersion: 1 })
    expect(supplyChainDecisionEnvelopeSchema.safeParse({ ...proposal, data: { ...proposal.data, approved: true } }).success).toBe(false)
  })

  it('accepts only a bounded two-location transfer proposal that still requires review', () => {
    const proposal = { code: 0 as const, message: 'success', data: {
      record: { id: 'a4b760dd-e108-4253-aac9-f142b903a810', scenario: 'inventory_transfer' as const,
        sku: 'SKU-1', productId: '2e7a83d0-49d9-41cb-b8a5-27193a966ebc',
        variantId: '1fd1a42f-3609-4953-b024-da6a35f4cd99', siteCode: 'US', synthetic: false },
      facts: { sourceLocationId: 'WH-A', destinationLocationId: 'WH-B' },
      calculation: { status: 'ready', proposedQuantity: 18, unit: 'piece' },
      decision: { decisionEventId: 'd7cae21f-1f1a-4d64-9abe-8a08d83f5799', type: 'decision.proposed' as const,
        decisionVersion: 1, status: 'ready', synthetic: false, blockers: [], reviewRequired: true as const },
    } }
    expect(supplyChainTransferProposalEnvelopeSchema.parse(proposal).data).toMatchObject({
      calculation: { proposedQuantity: 18 }, decision: { reviewRequired: true },
    })
    expect(supplyChainTransferProposalEnvelopeSchema.safeParse({ ...proposal,
      data: { ...proposal.data, events: [{ id: 'private-event' }] },
    }).success).toBe(false)
  })

  it('accepts bounded transfer execution status and rejects raw events or approval claims', () => {
    const response = { code: 0 as const, message: 'success', data: { action: 'submit' as const, status: 'unknown',
      decisionEventId: 'd7cae21f-1f1a-4d64-9abe-8a08d83f5799', phase: 'submit' as const,
      idempotencyKey: 'a'.repeat(64), externalReference: null,
      occurredAt: '2026-12-17T00:00:00.000Z', reviewRequired: false as const } }
    expect(supplyChainTransferExecutionEnvelopeSchema.parse(response).data).toMatchObject({ status: 'unknown', reviewRequired: false })
    expect(supplyChainTransferExecutionEnvelopeSchema.safeParse({ ...response,
      data: { ...response.data, event: { type: 'execution.receipt' } },
    }).success).toBe(false)
    expect(supplyChainTransferExecutionEnvelopeSchema.safeParse({ ...response,
      data: { ...response.data, reviewRequired: true },
    }).success).toBe(false)
  })

  it('accepts only bounded procurement execution status without raw events or approval claims', () => {
    const response = { code: 0 as const, message: 'success', data: { action: 'reconcile' as const, status: 'succeeded',
      decisionEventId: 'd7cae21f-1f1a-4d64-9abe-8a08d83f5799', phase: 'submit' as const,
      idempotencyKey: 'a'.repeat(64), externalReference: 'PO-1001',
      occurredAt: '2026-12-17T00:00:00.000Z', reviewRequired: false as const } }
    expect(supplyChainProcurementExecutionEnvelopeSchema.parse(response).data).toMatchObject({ action: 'reconcile', status: 'succeeded' })
    expect(supplyChainProcurementExecutionEnvelopeSchema.safeParse({ ...response,
      data: { ...response.data, event: { type: 'execution.receipt' } },
    }).success).toBe(false)
    expect(supplyChainProcurementExecutionEnvelopeSchema.safeParse({ ...response,
      data: { ...response.data, reviewRequired: true },
    }).success).toBe(false)
  })

  it('accepts only a safe pending-review manual execution receipt summary', () => {
    const response = { code: 0 as const, message: 'success', data: {
      receiptId: 'a4b760dd-e108-4253-aac9-f142b903a810',
      decisionEventId: 'd7cae21f-1f1a-4d64-9abe-8a08d83f5799',
      actionType: 'purchase_order_reported' as const, externalReference: 'PO-1001',
      reviewStatus: 'pending_review' as const, occurredAt: '2026-12-17T00:00:00.000Z', reviewRequired: true as const,
    } }
    expect(supplyChainExecutionReceiptEnvelopeSchema.parse(response).data).toMatchObject({
      actionType: 'purchase_order_reported', reviewStatus: 'pending_review', reviewRequired: true,
    })
    expect(supplyChainExecutionReceiptEnvelopeSchema.parse({ ...response,
      data: { ...response.data, reviewStatus: 'verified', reviewRequired: false },
    }).data).toMatchObject({ reviewStatus: 'verified', reviewRequired: false })
    expect(supplyChainExecutionReceiptEnvelopeSchema.safeParse({ ...response,
      data: { ...response.data, note: 'private evidence' },
    }).success).toBe(false)
    expect(supplyChainExecutionReceiptEnvelopeSchema.safeParse({ ...response,
      data: { ...response.data, reviewStatus: 'approved' },
    }).success).toBe(false)
  })

  it('accepts only a safe procurement proposal linked to a source decision and supplier selection', () => {
    const response = { code: 0 as const, message: 'success', data: {
      record: { id: 'a4b760dd-e108-4253-aac9-f142b903a810', scenario: 'procurement' as const, sku: 'SKU-1',
        productId: '2e7a83d0-49d9-41cb-b8a5-27193a966ebc', variantId: '1fd1a42f-3609-4953-b024-da6a35f4cd99',
        siteCode: 'US', synthetic: false },
      decision: { decisionEventId: 'd7cae21f-1f1a-4d64-9abe-8a08d83f5799', type: 'decision.proposed' as const,
        decisionVersion: 1, status: 'ready', synthetic: false, blockers: [], reviewRequired: true as const },
      source: { recordId: 'b4b760dd-e108-4253-aac9-f142b903a811', decisionEventId: 'c4b760dd-e108-4253-aac9-f142b903a812' },
      quantity: { value: 12, unit: 'piece' }, quantityBasis: 'without_inbound' as const,
      supplier: { id: 'e4b760dd-e108-4253-aac9-f142b903a813', name: 'Supplier A' },
    } }
    expect(supplyChainProcurementProposalEnvelopeSchema.parse(response).data).toMatchObject({
      decision: { reviewRequired: true }, quantityBasis: 'without_inbound',
    })
    expect(supplyChainProcurementProposalEnvelopeSchema.safeParse({ ...response,
      data: { ...response.data, events: [{ id: 'private-event' }] },
    }).success).toBe(false)
  })

  it('validates task-linked record discovery and preserves Uouo source evidence', () => {
    const records = { code: 0, message: 'success', data: { total: 1, records: [{
      id: 'a4b760dd-e108-4253-aac9-f142b903a810', scenario: 'inventory_replenishment',
      title: 'Replenishment', sku: 'SKU-1', productId: '2e7a83d0-49d9-41cb-b8a5-27193a966ebc',
      variantId: '1fd1a42f-3609-4953-b024-da6a35f4cd99', siteCode: 'US', locationId: 'WH-1',
      synthetic: false, source: { kind: 'task_message', request_ref: 'a'.repeat(64) },
      createdAt: '2026-12-17T00:00:00.000Z', updatedAt: '2026-12-17T00:00:00.000Z',
    }] } }
    expect(supplyChainRecordsEnvelopeSchema.parse(records).data.records).toHaveLength(1)
    expect(supplyChainRecordsEnvelopeSchema.safeParse({ ...records, data: { ...records.data,
      records: [{ ...records.data.records[0], ownerId: 'private' }] } }).success).toBe(false)

    const available = { value: 24, unit: 'piece', observedAt: '2026-12-16T23:00:00.000Z', state: 'fresh',
      source: { connectorId: 'erp-main', sourceSystem: 'odoo', sourceRecordId: 'stock-42',
        observedAt: '2026-12-16T23:00:00.000Z', synthetic: false, scope: 'live' } }
    const facts = { code: 0, message: 'success', data: { scenario: 'inventory_replenishment' as const,
      source: 'live_replenishment_facts' as const, synthetic: false,
      supplyChain: { available, conflicts: [{ field: 'available', reason: 'conflicting_sources' }],
        logisticsExceptions: [
          { code: 'source_reports_delay', state: 'delayed', sku: 'SKU-1', isStale: false },
          { code: 'expected_date_elapsed', state: 'confirmed', sku: 'SKU-1', isStale: false },
          { code: 'expected_date_elapsed_unconfirmed', state: 'unconfirmed', sku: 'SKU-2', isStale: true },
        ] },
      calculation: { status: 'waiting_for_data', blockers: ['FACT_CONFLICT'], executable: false },
      sandboxScenario: null, syntheticReservation: null, decisionFreshness: null } }
    expect(supplyChainFactsEnvelopeSchema.parse(facts).data).toMatchObject({
      supplyChain: { available, conflicts: [{ field: 'available', reason: 'conflicting_sources' }],
        logisticsExceptions: [
          { code: 'source_reports_delay', state: 'delayed', sku: 'SKU-1', isStale: false },
          { code: 'expected_date_elapsed', state: 'confirmed', sku: 'SKU-1', isStale: false },
          { code: 'expected_date_elapsed_unconfirmed', state: 'unconfirmed', sku: 'SKU-2', isStale: true },
        ] },
      calculation: { status: 'waiting_for_data', blockers: ['FACT_CONFLICT'], executable: false },
    })
  })

  it('validates bounded Task outcomes and ERP receipts without accepting private events', () => {
    const envelope = { success: true as const, data: {
      task_id: 'f21b6008-aaf9-4f52-8ecb-d9bf49970e39', title: 'Review inventory', status: 'completed' as const,
      domain: 'supply_chain' as const,
      created_at: '2026-12-17T00:00:00.000Z', updated_at: '2026-12-17T00:01:00.000Z',
      activity: {
        outcomes: [{ type: 'result_summary' as const, summary: 'Purchase order PO-123 was created.', created_at: '2026-12-17T00:01:00.000Z' }],
        receipts: [{ system: 'Odoo', document_number: 'PO-123', status: 'draft', occurred_at: '2026-12-17T00:01:00.000Z' }],
      },
    } }
    expect(taskHandoffEnvelopeSchema.parse(envelope).data).toMatchObject({ domain: 'supply_chain', activity: envelope.data.activity })
    expect(taskHandoffEnvelopeSchema.safeParse({ ...envelope, data: { ...envelope.data, domain: 'unknown' } }).success).toBe(false)
    expect(taskHandoffEnvelopeSchema.safeParse({ ...envelope,
      data: { ...envelope.data, activity: { ...envelope.data.activity, events: [{ type: 'user_message', text: 'private' }] } },
    }).success).toBe(false)
    expect(taskHandoffEnvelopeSchema.safeParse({ ...envelope,
      data: { ...envelope.data, approval: { status: 'pending', scope: 'plan', approver: 'private' } },
    }).success).toBe(false)
    expect(taskHandoffEnvelopeSchema.safeParse({ ...envelope,
      data: { ...envelope.data, approval: { status: 'approved', scope: 'plan' } },
    }).success).toBe(false)
    expect(taskHandoffEnvelopeSchema.safeParse({ ...envelope,
      data: { ...envelope.data, approval: { status: 'pending', scope: 'action' } },
    }).success).toBe(false)
    expect(taskHandoffEnvelopeSchema.safeParse({ ...envelope,
      data: { ...envelope.data, status: 'waiting_approval', plan: { version: 1, status: 'approved', step_count: 1 },
        approval: { status: 'pending', scope: 'plan' } },
    }).success).toBe(false)
    expect(taskHandoffEnvelopeSchema.parse({ ...envelope,
      data: { ...envelope.data, status: 'waiting_approval', approval: { status: 'pending', scope: 'action' } },
    }).data.approval).toEqual({ status: 'pending', scope: 'action' })
  })
})
