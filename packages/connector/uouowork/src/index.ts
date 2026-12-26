/** Tenant-aware Uouo Work skills and directly executable capabilities for Harness sessions. */

import type { Context } from '@deepseek-ai/cordis'
import { createHash } from 'node:crypto'
import { BUNDLED_SKILL_RANK, isSkillName } from '@deepseek-ai/dsh-skill'
import type {
  SkillCandidate, SkillDefinition, SkillLookupOptions, SkillProvider, SkillProviderControl, SkillProviderObservation,
} from '@deepseek-ai/dsh-skill'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { UouoCapability, UouoCapabilityCatalog, UouoCapabilityResult, UouoSkill, UouoTenantId } from '@deepseek-ai/dsh-uouowork-account/types'
import { DIRECT_EXECUTABLE_CAPABILITY_IDS, DIRECT_HARNESS_CONFIRMATION_CAPABILITY_IDS, DIRECT_HUMAN_APPROVAL_CAPABILITY_IDS, DIRECT_WRITE_CAPABILITY_IDS } from '@deepseek-ai/dsh-uouowork-account/src/protocol.ts'
import { defineTool, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-uouowork-account'
import type {} from '@deepseek-ai/dsh-session-query'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-skill'
import { toTaskHandoffResult } from './handoff.ts'
import { catalogForAgentPreset } from './skill-presets.ts'

/** Cordis plugin name. */
export const name = 'uouowork'
/** Host services used by the Uouo Work skill and capability contributions. */
export const inject = ['uouoAccount', 'sessionQuery', 'skills', 'tools']

const taskHandoffOutputSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    taskId: { type: 'string', required: true },
    domain: { type: 'string', enum: ['schedule', 'meeting', 'message', 'group', 'workflow', 'product', 'partner', 'supply_chain'] },
    title: { type: 'string', required: true },
    status: { type: 'string', enum: ['draft', 'running', 'waiting_user', 'waiting_approval', 'waiting_event', 'completed', 'failed', 'cancelled', 'archived'], required: true },
    createdAt: { type: 'string', required: true },
    updatedAt: { type: 'string', required: true },
    taskUrl: { type: 'string', required: true },
    plan: { oneOf: [
      { type: 'object', additionalProperties: false, properties: {
        version: { type: 'integer', required: true },
        status: { type: 'string', enum: ['proposed', 'approved', 'rejected', 'superseded'], required: true },
        stepCount: { type: 'integer', required: true },
      } },
      { type: 'null' },
    ] },
    runStatus: { oneOf: [
      { type: 'string', enum: ['planning', 'running', 'waiting_user', 'waiting_approval', 'waiting_event', 'completed', 'failed', 'cancelled', 'timed_out'] },
      { type: 'null' },
    ] },
    approval: { oneOf: [
      { type: 'object', additionalProperties: false, properties: {
        status: { type: 'string', enum: ['pending'], required: true },
        scope: { type: 'string', enum: ['plan', 'action'], required: true },
      } },
      { type: 'null' },
    ] },
    activity: { required: true, oneOf: [
      { type: 'object', additionalProperties: false, properties: {
        outcomes: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
          type: { type: 'string', enum: ['result_summary', 'error'], required: true },
          summary: { type: 'string', required: true },
          createdAt: { type: 'string', required: true },
        } } },
        receipts: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
          system: { type: 'string', required: true },
          documentNumber: { type: 'string', required: true },
          status: { type: 'string', required: true },
          occurredAt: { type: 'string', required: true },
        } } },
      } },
      { type: 'null' },
    ] },
    nextStep: { type: 'string', required: true },
  },
} as const

/** Register tenant-published instructions, read-only capabilities, and Uouo Task handoff tools. */
export function apply(ctx: Context): void {
  ctx.effect(() => {
    let providerControl: SkillProviderControl | undefined
    const disposeProvider = ctx.skills.registerProvider((control) => {
      providerControl = control
      return new UouoWorkSkillProvider(ctx, control)
    })
    const stopTenant = ctx.on('uouo-account/tenant-changed', () => providerControl?.invalidate())
    const stopSignOut = ctx.on('uouo-account/signed-out', () => providerControl?.invalidate())
    return () => {
      stopTenant()
      stopSignOut()
      disposeProvider()
    }
  }, 'uouowork: tenant skill catalog')

  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'uouowork_capability',
    description: 'Run one directly executable Uouo Work Skill capability (read or write) for the current Harness task. '
      + 'Use this tool for all Uouo Work business data (schedules, sales, products, partners, etc.); `cordis_inspect` is only for runtime API discovery and has no "uouowork" provider. '
      + 'Load the relevant Skill first and use an exact capability ID listed for this Session; never guess IDs or reuse an ID from another tenant or user. '
      + 'For a write capability, confirm the exact target and payload with the user before calling. '
      + 'If an ID is absent or requires the Uouo Work Agent Task confirmation flow, the tool returns a recoverable capability_unavailable result with this Session’s directly executable IDs.',
    parameters: {
      capability_id: { type: 'string', required: true, description: 'Exact capability ID listed by the current Session tenant skill or catalog. Do not infer aliases.' },
      input: { type: 'object', required: true, additionalProperties: true, description: 'Capability-specific JSON input validated by Uouo Work.' },
    },
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      const caller = exec.agent
      if (caller === undefined) throw new ToolContextUnavailableError('uouowork_capability requires a tenant-bound Harness task')
      exec.signal.throwIfAborted()
      let result: UouoCapabilityResult
      try {
        result = await ctx.uouoAccount.invokeCapabilityForSession(caller.id, args.capability_id, args.input, exec.signal)
      } catch (error) {
        if (hasCapabilityInvalidInput(error)) {
          const catalog = await readSessionCatalog(ctx, caller.id, exec.signal)
          exec.signal.throwIfAborted()
          const inputSchema = catalog.capabilities.find(capability => capability.id === args.capability_id)?.inputSchema
          if (inputSchema !== undefined) {
            return {
              status: 'invalid_input' as const,
              capability_id: args.capability_id,
              error: error instanceof Error ? error.message : 'Uouo Work rejected the capability input.',
              input_schema: inputSchema,
              next_step: 'Retry with input fields matching input_schema exactly; do not guess field names.',
            }
          }
        }
        if (!hasCapabilityNotImplementedCode(error)) throw error
        const catalog = await readSessionCatalog(ctx, caller.id, exec.signal)
        exec.signal.throwIfAborted()
        if (catalog.capabilities.some(capability => capability.id === args.capability_id)) throw error
        const availableCapabilityIds = catalog.capabilities.filter(isDirectExecutableCapability).map(capability => capability.id)
        return {
          status: 'capability_unavailable' as const,
          available_capability_ids: availableCapabilityIds,
          next_step: availableCapabilityIds.length === 0
            ? 'No directly executable capability is available for this Session. Use the Uouo Work Agent Task flow.'
            : 'Load the matching tenant Skill and retry with one of the listed IDs. Do not guess another ID.',
        }
      }
      if (result.kind === 'calendar-conflicts') {
        return { ...result, conflicts: result.conflicts.map(conflict => ({ ...conflict })) }
      }
      const payload: Record<string, unknown> = { ...result }
      if ('records' in result && Array.isArray(result.records)) {
        payload.records = result.records.map((record) => {
          if ('roles' in record) {
            const { roles, ...fields } = record
            return { ...fields, roles: [...roles] }
          }
          return { ...record }
        })
      }
      return JSON.parse(JSON.stringify(payload))
    },
  })), 'uouowork: direct Skill capability tool')

  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'uouowork_supply_chain_record_create',
    description: 'Create or reuse an owned replenishment analysis record linked to a Uouo Work Task. Uouo Work validates the Task and active product variant; the tool does not invent facts or create an external order.',
    parameters: {
      task_id: { type: 'string', required: true, description: 'Owned Uouo Work Task identifier.' },
      title: { type: 'string', description: 'Optional short analysis title.' },
      sku: { type: 'string', required: true },
      product_id: { type: 'string', required: true },
      variant_id: { type: 'string', required: true },
      site_code: { type: 'string', required: true },
      location_id: { type: 'string', required: true },
    },
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      const caller = exec.agent
      if (caller === undefined) throw new ToolContextUnavailableError('uouowork_supply_chain_record_create requires a tenant-bound Harness task')
      exec.signal.throwIfAborted()
      const result = await ctx.uouoAccount.createSupplyChainRecordForSession(caller.id, args.task_id, {
        ...(args.title === undefined ? {} : { title: args.title }), sku: args.sku,
        productId: args.product_id, variantId: args.variant_id, siteCode: args.site_code,
        locationId: args.location_id, idempotencyKey: exec.callId,
      }, exec.signal)
      return { created: result.created, record: { id: result.record.id, scenario: result.record.scenario,
        title: result.record.title, sku: result.record.sku, productId: result.record.productId,
        variantId: result.record.variantId, siteCode: result.record.siteCode, locationId: result.record.locationId,
        synthetic: result.record.synthetic, source: { ...result.record.source },
        createdAt: result.record.createdAt, updatedAt: result.record.updatedAt } }
    },
  })), 'uouowork: create task-linked replenishment record')

  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'uouowork_supply_chain_records',
    description: 'List safe replenishment, transfer, and procurement analysis records attached to an owned Uouo Work Task. The list is task-scoped and contains no workflow or execution events.',
    parameters: { task_id: { type: 'string', required: true, description: 'Owned Uouo Work Task identifier.' } },
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      const caller = exec.agent
      if (caller === undefined) throw new ToolContextUnavailableError('uouowork_supply_chain_records requires a tenant-bound Harness task')
      exec.signal.throwIfAborted()
      const records = await ctx.uouoAccount.listSupplyChainRecordsForSession(caller.id, args.task_id, exec.signal)
      return { total: records.total, records: records.records.map(record => ({ ...record, source: { ...record.source } })) }
    },
  })), 'uouowork: owned supply-chain records')

  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'uouowork_supply_chain_facts',
    description: 'Read Uouo Work facts or a recorded plan for an owned supply-chain Task record. Replenishment includes current inventory, demand, inbound supply, supplier terms, and logistics exceptions classified as source-reported delay, elapsed confirmed ETA, or elapsed unconfirmed ETA; none alone establishes a customer SLA breach. Transfer returns current two-location facts and deterministic calculations; procurement returns its recorded plan and linked approval/receipt status, not current inventory. Preserve missing, stale, conflict, and synthetic states.',
    parameters: {
      task_id: { type: 'string', required: true, description: 'Owned Uouo Work Task identifier.' },
      record_id: { type: 'string', required: true, description: 'Replenishment record associated with that Task.' },
    },
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      const caller = exec.agent
      if (caller === undefined) throw new ToolContextUnavailableError('uouowork_supply_chain_facts requires a tenant-bound Harness task')
      exec.signal.throwIfAborted()
      const facts = await ctx.uouoAccount.getSupplyChainFactsForSession(caller.id, args.task_id, args.record_id, exec.signal)
      return {
        scenario: facts.scenario,
        source: facts.source,
        synthetic: facts.synthetic,
        ...(facts.evaluatedAt === undefined ? {} : { evaluatedAt: facts.evaluatedAt }),
        ...(facts.supplyChain === undefined ? {} : {
          supplyChain: facts.supplyChain === null ? null : { ...facts.supplyChain },
        }),
        ...(facts.calculation === undefined ? {} : { calculation: { ...facts.calculation } }),
        ...(facts.sandboxScenario === undefined ? {} : {
          sandboxScenario: facts.sandboxScenario === null ? null : { ...facts.sandboxScenario },
        }),
        ...(facts.syntheticReservation === undefined ? {} : {
          syntheticReservation: facts.syntheticReservation === null ? null : { ...facts.syntheticReservation },
        }),
        ...(facts.decisionFreshness === undefined ? {} : {
          decisionFreshness: facts.decisionFreshness === null ? null : { ...facts.decisionFreshness },
        }),
        ...(facts.facts === undefined ? {} : { facts: { ...facts.facts } }),
        ...(facts.plan === undefined ? {} : { plan: { ...facts.plan } }),
        ...(facts.sourceDecision === undefined ? {} : {
          sourceDecision: facts.sourceDecision === null ? null : { ...facts.sourceDecision },
        }),
        ...(facts.approval === undefined ? {} : { approval: facts.approval === null ? null : { ...facts.approval } }),
        ...(facts.handoff === undefined ? {} : { handoff: facts.handoff === null ? null : { ...facts.handoff } }),
        ...(facts.receipt === undefined ? {} : { receipt: facts.receipt === null ? null : { ...facts.receipt } }),
        ...(facts.currentInventoryIncluded === undefined ? {} : { currentInventoryIncluded: facts.currentInventoryIncluded }),
      }
    },
  })), 'uouowork: owned supply-chain facts')

  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'uouowork_supply_chain_decision',
    description: 'Record or refresh Uouo Work’s deterministic replenishment decision proposal for an owned Task record. The proposal remains unapproved and must be reviewed in Uouo Work; this tool cannot approve or execute it.',
    parameters: {
      task_id: { type: 'string', required: true, description: 'Owned Uouo Work Task identifier.' },
      record_id: { type: 'string', required: true, description: 'Replenishment record associated with that Task.' },
      reason: { type: 'string', description: 'Required when revising a decision after its facts changed.' },
    },
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      const caller = exec.agent
      if (caller === undefined) throw new ToolContextUnavailableError('uouowork_supply_chain_decision requires a tenant-bound Harness task')
      exec.signal.throwIfAborted()
      const result = await ctx.uouoAccount.proposeSupplyChainDecisionForSession(
        caller.id, args.task_id, args.record_id, args.reason, exec.signal,
      )
      return { ...result, blockers: [...result.blockers], calculation: { ...result.calculation } }
    },
  })), 'uouowork: propose deterministic supply-chain decision')

  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'uouowork_supply_chain_transfer_plan',
    description: 'Record Uouo Work’s deterministic inventory transfer proposal using current source and destination facts. It remains unapproved and must be reviewed in Uouo Work; this tool cannot approve or execute the transfer.',
    parameters: {
      task_id: { type: 'string', required: true, description: 'Owned Uouo Work Task identifier.' },
      sku: { type: 'string', required: true },
      product_id: { type: 'string', required: true },
      variant_id: { type: 'string', required: true },
      site_code: { type: 'string', required: true },
      source_location_id: { type: 'string', required: true },
      destination_location_id: { type: 'string', required: true },
      target_cover_days: { type: 'number', required: true },
      source_safety_quantity: { type: 'number', required: true },
      destination_safety_quantity: { type: 'number', required: true },
    },
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      const caller = exec.agent
      if (caller === undefined) throw new ToolContextUnavailableError('uouowork_supply_chain_transfer_plan requires a tenant-bound Harness task')
      exec.signal.throwIfAborted()
      const result = await ctx.uouoAccount.planSupplyChainTransferForSession(caller.id, args.task_id, {
        sku: args.sku, productId: args.product_id, variantId: args.variant_id, siteCode: args.site_code,
        sourceLocationId: args.source_location_id, destinationLocationId: args.destination_location_id,
        targetCoverDays: args.target_cover_days, sourceSafetyQuantity: args.source_safety_quantity,
        destinationSafetyQuantity: args.destination_safety_quantity,
      }, exec.callId, exec.signal)
      return { ...result, record: { ...result.record }, facts: { ...result.facts },
        calculation: { ...result.calculation }, decision: { ...result.decision, blockers: [...result.decision.blockers] } }
    },
  })), 'uouowork: propose deterministic supply-chain transfer plan')

  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'uouowork_supply_chain_transfer_execute',
    description: 'Submit an already prepared Uouo Work transfer only after its linked Workflow has approved the current decision, or reconcile an unknown result with the original idempotency key. It cannot create a draft, approve, or repeat a submission.',
    parameters: {
      action: { type: 'string', enum: ['submit', 'reconcile'], required: true },
      task_id: { type: 'string', required: true },
      record_id: { type: 'string', required: true },
      connector_id: { type: 'string', required: true },
      decision_event_id: { type: 'string', required: true },
      idempotency_key: { type: 'string', description: 'Required only for reconcile; use the key returned by the original submit.' },
      external_reference: { type: 'string', description: 'Optional known provider reference for reconciliation.' },
    },
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      const caller = exec.agent
      if (caller === undefined) throw new ToolContextUnavailableError('uouowork_supply_chain_transfer_execute requires a tenant-bound Harness task')
      exec.signal.throwIfAborted()
      const result = await ctx.uouoAccount.executeSupplyChainTransferForSession(caller.id, args.task_id, args.record_id, {
        action: args.action, connectorId: args.connector_id, decisionEventId: args.decision_event_id,
        ...(args.idempotency_key === undefined ? {} : { idempotencyKey: args.idempotency_key }),
        ...(args.external_reference === undefined ? {} : { externalReference: args.external_reference }),
      }, exec.callId, exec.signal)
      return { ...result }
    },
  })), 'uouowork: execute approved supply-chain transfer')

  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'uouowork_supply_chain_procurement_execute',
    description: 'Submit an already prepared Uouo Work procurement draft only after its linked Workflow approved the current decision, or reconcile an unknown result with the original idempotency key. It cannot create a draft, approve, or repeat a submission.',
    parameters: {
      action: { type: 'string', enum: ['submit', 'reconcile'], required: true },
      task_id: { type: 'string', required: true },
      record_id: { type: 'string', required: true },
      connector_id: { type: 'string', required: true },
      decision_event_id: { type: 'string', required: true },
      idempotency_key: { type: 'string', description: 'Required only for reconcile; use the key returned by the original submit.' },
      external_reference: { type: 'string', description: 'Optional known provider reference for reconciliation.' },
    },
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      const caller = exec.agent
      if (caller === undefined) throw new ToolContextUnavailableError('uouowork_supply_chain_procurement_execute requires a tenant-bound Harness task')
      exec.signal.throwIfAborted()
      const result = await ctx.uouoAccount.executeSupplyChainProcurementForSession(caller.id, args.task_id, args.record_id, {
        action: args.action, connectorId: args.connector_id, decisionEventId: args.decision_event_id,
        ...(args.idempotency_key === undefined ? {} : { idempotencyKey: args.idempotency_key }),
        ...(args.external_reference === undefined ? {} : { externalReference: args.external_reference }),
      }, exec.callId, exec.signal)
      return { ...result }
    },
  })), 'uouowork: execute approved supply-chain procurement')

  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'uouowork_supply_chain_procurement_plan',
    description: 'Create a review-required procurement proposal from the latest fresh replenishment decision and the supplier selection already saved in Uouo Work. It does not create an RFQ, purchase order, or external draft.',
    parameters: {
      task_id: { type: 'string', required: true },
      source_record_id: { type: 'string', required: true },
      source_decision_event_id: { type: 'string', required: true },
      quantity_basis: { type: 'string', enum: ['with_confirmed_inbound', 'without_inbound'], required: true,
        description: 'Explicitly choose whether confirmed inbound supply reduces the proposed purchase quantity.' },
    },
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      const caller = exec.agent
      if (caller === undefined) throw new ToolContextUnavailableError('uouowork_supply_chain_procurement_plan requires a tenant-bound Harness task')
      exec.signal.throwIfAborted()
      const result = await ctx.uouoAccount.planSupplyChainProcurementForSession(caller.id, args.task_id, {
        sourceRecordId: args.source_record_id, sourceDecisionEventId: args.source_decision_event_id,
        quantityBasis: args.quantity_basis,
      }, exec.callId, exec.signal)
      return { ...result, record: { ...result.record }, decision: { ...result.decision, blockers: [...result.decision.blockers] },
        source: { ...result.source }, quantity: { ...result.quantity }, supplier: { ...result.supplier } }
    },
  })), 'uouowork: propose supply-chain procurement plan')

  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'uouowork_supply_chain_receipt_report',
    description: 'Record a manual supply-chain action the user says is already complete, with their external reference and evidence reference. Uouo Work rechecks the current approved decision and facts, then creates a pending-review receipt; this tool never performs the external action or verifies evidence itself.',
    parameters: {
      task_id: { type: 'string', required: true },
      record_id: { type: 'string', required: true },
      decision_event_id: { type: 'string', required: true },
      action_type: { type: 'string', enum: ['purchase_order_reported', 'inventory_transfer_reported', 'other'], required: true },
      external_reference: { type: 'string', required: true, description: 'External purchase or transfer reference supplied by the user.' },
      evidence_reference: { type: 'string', required: true, description: 'Evidence reference supplied by the user. Do not invent one.' },
      note: { type: 'string', required: true, description: 'User-provided description of the already completed manual action.' },
    },
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      const caller = exec.agent
      if (caller === undefined) throw new ToolContextUnavailableError('uouowork_supply_chain_receipt_report requires a tenant-bound Harness task')
      exec.signal.throwIfAborted()
      const result = await ctx.uouoAccount.reportSupplyChainExecutionReceiptForSession(caller.id, args.task_id, args.record_id, {
        decisionEventId: args.decision_event_id, actionType: args.action_type,
        externalReference: args.external_reference, evidenceReference: args.evidence_reference, note: args.note,
      }, exec.callId, exec.signal)
      return { ...result }
    },
  })), 'uouowork: report completed manual supply-chain action')

  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'uouowork_task_handoff',
    description: 'Create an idempotent draft Task in Uouo Work. Use uouowork_task_continue after the user asks to start or continue its work; the Host uses Uouo Work Agent with per-action approval required.',
    parameters: {
      domain: { type: 'string', required: true, enum: ['schedule', 'meeting', 'message', 'group', 'workflow', 'product', 'partner', 'supply_chain'], description: 'Business domain for the requested work.' },
      title: { type: 'string', description: 'Short Task title.' },
      goal: { type: 'string', required: true, description: 'User goal to review and start in Uouo Work.' },
    },
    output: {
      schema: taskHandoffOutputSchema,
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      const caller = exec.agent
      if (caller === undefined) throw new ToolContextUnavailableError('uouowork_task_handoff requires a tenant-bound Harness task')
      exec.signal.throwIfAborted()
      const task = await ctx.uouoAccount.handoffTaskForSession(caller.id, {
        requestId: exec.callId, domain: args.domain, ...(args.title === undefined ? {} : { title: args.title }), goal: args.goal,
      }, exec.signal)
      return toTaskHandoffResult(task, ctx.uouoAccount.getServiceOrigin())
    },
  })), 'uouowork: Uouo Work draft task handoff')

  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'uouowork_task_continue',
    description: 'Send a source-free user message to an owned Uouo Work Task. The Host fixes Agent mode and request_approval policy; this tool cannot approve plans or skip Uouo Work confirmations.',
    parameters: {
      task_id: { type: 'string', required: true, description: 'The Uouo Work Task ID returned by uouowork_task_handoff.' },
      message: { type: 'string', required: true, description: 'The user goal or latest user-provided continuation for this Task.' },
    },
    output: {
      schema: taskHandoffOutputSchema,
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      const caller = exec.agent
      if (caller === undefined) throw new ToolContextUnavailableError('uouowork_task_continue requires a tenant-bound Harness task')
      exec.signal.throwIfAborted()
      const task = await ctx.uouoAccount.sendTaskMessageForSession(caller.id, {
        taskId: args.task_id, requestId: exec.callId, message: args.message,
      }, exec.signal)
      return toTaskHandoffResult(task, ctx.uouoAccount.getServiceOrigin())
    },
  })), 'uouowork: request-approved Task continuation')

  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'uouowork_task_status',
    description: 'Read the server-owned status of a Uouo Work Task previously handed off in this Harness Session.',
    parameters: { task_id: { type: 'string', required: true, description: 'The Uouo Work Task ID returned by uouowork_task_handoff.' } },
    output: {
      schema: taskHandoffOutputSchema,
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      const caller = exec.agent
      if (caller === undefined) throw new ToolContextUnavailableError('uouowork_task_status requires a tenant-bound Harness task')
      exec.signal.throwIfAborted()
      const task = await ctx.uouoAccount.getTaskForSession(caller.id, args.task_id, exec.signal)
      const result = toTaskHandoffResult(task, ctx.uouoAccount.getServiceOrigin())
      return { ...result, ...(result.activity == null ? { activity: null } : { activity: {
        outcomes: result.activity.outcomes.map(outcome => ({ ...outcome })),
        receipts: result.activity.receipts.map(receipt => ({ ...receipt })),
      } }) }
    },
  })), 'uouowork: owned task status')
}

class UouoWorkSkillProvider implements SkillProvider {
  readonly name = 'uouowork'

  /** @param ctx - Host context with Uouo account access. @param control - provider lifecycle controls. */
  constructor(private readonly ctx: Context, private readonly control: SkillProviderControl) {}

  /** List only tenant skills with stored instructions and executable Host capability links. */
  async list(options: SkillLookupOptions): Promise<readonly SkillCandidate[] | SkillProviderObservation> {
    const sessionId = options.sessionId
    if (sessionId === undefined) return []
    options.signal?.throwIfAborted()
    const catalog = await this.catalogForSession(sessionId, options.signal)
    options.signal?.throwIfAborted()
    return candidatesFor(catalog)
  }

  /** Load the exact stored instruction body only for the Session that discovered it. */
  async get(candidate: SkillCandidate, options: SkillLookupOptions): Promise<SkillDefinition | undefined> {
    const sessionId = options.sessionId
    if (sessionId === undefined) return undefined
    options.signal?.throwIfAborted()
    const locator = parseLocator(candidate.locator)
    if (locator === undefined) return undefined
    const tenantId = await this.ctx.uouoAccount.getTenantForSession(sessionId)
    if (tenantId !== locator.tenantId) return undefined
    const catalog = await this.catalogForSession(sessionId, options.signal)
    options.signal?.throwIfAborted()
    if (catalog.tenantId !== locator.tenantId) {
      return undefined
    }
    if (locator.kind === 'capability') {
      const capability = catalog.capabilities.find(entry => entry.id === locator.capabilityId && entry.version === locator.version)
      if (capability === undefined || !isDirectExecutableCapability(capability)) {
        this.control.invalidate()
        return undefined
      }
      const { rank: _rank, locator: _locator, ...summary } = candidate
      return { ...summary, content: renderCapabilityInstructions(capability) }
    }
    const skill = catalog.skills.find(entry => entry.id === locator.skillId && entry.version === locator.version)
    if (skill === undefined || !skill.instructionsAvailable || skill.instructions.length === 0) {
      this.control.invalidate()
      return undefined
    }
    const { rank: _rank, locator: _locator, ...summary } = candidate
    const directCapabilities = catalog.capabilities.filter(isDirectExecutableCapability)
      .filter(capability => skill.capabilityIds.includes(capability.id))
    const directCapabilityIds = directCapabilities.map(capability => capability.id)
    const inputSchemas = new Map(directCapabilities.map(capability => [capability.id, capability.inputSchema]))
    const writeCapabilityIds = new Set(directCapabilities
      .filter(capability => capability.sideEffect !== 'read_only')
      .map(capability => capability.id))
    const capabilityIds = [...new Set([...catalog.capabilities.map(capability => capability.id), ...skill.capabilityIds])]
    return {
      ...summary,
      description: projectCapabilityReferences(skill.description, directCapabilityIds, capabilityIds),
      content: renderInstructions(skill, directCapabilityIds, capabilityIds, inputSchemas, writeCapabilityIds),
    }
  }

  /** Read the durable preset selection before exposing the tenant's matching Skills. */
  private async catalogForSession(sessionId: NonNullable<SkillLookupOptions['sessionId']>, signal: AbortSignal | undefined) {
    return readSessionCatalog(this.ctx, sessionId, signal)
  }
}

async function readSessionCatalog(
  ctx: Context,
  sessionId: NonNullable<SkillLookupOptions['sessionId']>,
  signal: AbortSignal | undefined,
): Promise<UouoCapabilityCatalog> {
  const observation = await ctx.sessionQuery.observeSession(sessionId, signal === undefined ? {} : { signal })
  let agentPreset: string | null | undefined
  try {
    agentPreset = observation.projections?.values.agentPreset
  } finally {
    observation[Symbol.dispose]()
  }
  signal?.throwIfAborted()
  return catalogForAgentPreset(await ctx.uouoAccount.listCapabilitiesForSession(sessionId), agentPreset)
}

function hasCapabilityNotImplementedCode(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error
    && error.code === 'UOUO_CAPABILITY_NOT_IMPLEMENTED'
}

function hasCapabilityInvalidInput(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  const code = typeof error === 'object' && 'code' in error ? error.code : undefined
  return (code === 'UOUO_API_FAILED' || code === undefined)
    && error.message.includes('HTTP 400') && error.message.includes('INVALID_INPUT')
}

type SkillLocator =
  | { readonly kind: 'skill'; readonly tenantId: UouoTenantId; readonly skillId: string; readonly version: string }
  | { readonly kind: 'capability'; readonly tenantId: UouoTenantId; readonly capabilityId: string; readonly version: string }

function candidatesFor(catalog: UouoCapabilityCatalog): SkillCandidate[] {
  const capabilities = new Map(catalog.capabilities.map(capability => [capability.id, capability]))
  const publishedSkills = catalog.skills.flatMap((skill): SkillCandidate[] => {
    if (!skill.instructionsAvailable || skill.instructions.trim().length === 0) return []
    const name = skillName(skill.id)
    const capabilityIds = skill.capabilityIds.filter((id) => {
      const capability = capabilities.get(id)
      return capability !== undefined && isDirectExecutableCapability(capability)
    })
    const allCapabilityIds = [...new Set([...capabilities.keys(), ...skill.capabilityIds])]
    const capabilityAccess = capabilityAccessDescription(capabilityIds)
    return [{
      name,
      description: `${projectCapabilityReferences(
        skill.description.trim() || skill.name.trim() || `Uouo Work ${skill.kind}`,
        capabilityIds,
        allCapabilityIds,
      )} ${capabilityAccess}`,
      invocation: { modelInvocable: true, userInvocable: true },
      source: 'custom',
      provider: 'uouowork',
      rank: BUNDLED_SKILL_RANK - 1,
      locator: { kind: 'skill', tenantId: catalog.tenantId, skillId: skill.id, version: skill.version } satisfies SkillLocator,
      metadata: {
        uouoSkillId: skill.id,
        kind: skill.kind,
        version: skill.version,
        capabilityIds,
        ...(skill.businessDomains === undefined ? {} : { businessDomains: [...skill.businessDomains] }),
        ...(skill.pluginMetadata === undefined ? {} : { plugin: skill.pluginMetadata }),
      },
    }]
  })
  const capabilitySkills = catalog.capabilities.filter(isDirectExecutableCapability).map((capability): SkillCandidate => ({
    name: skillName(capability.id),
    description: `${capability.purpose.trim() || 'Uouo Work Skill capability.'} Exact capability ID: ${capability.id}.`,
    invocation: { modelInvocable: true, userInvocable: true },
    source: 'custom',
    provider: 'uouowork',
    rank: BUNDLED_SKILL_RANK - 1,
    locator: { kind: 'capability', tenantId: catalog.tenantId, capabilityId: capability.id, version: capability.version } satisfies SkillLocator,
    metadata: {
      uouoCapabilityId: capability.id,
      sideEffect: capability.sideEffect,
      confirmationPolicy: capability.confirmationPolicy,
      requiredPermissions: capability.requiredPermissions,
      tenantScope: capability.tenantScope,
      objectScope: capability.objectScope,
      inputSchema: capability.inputSchema,
    },
  }))
  return [...publishedSkills, ...capabilitySkills]
}

function capabilityAccessDescription(capabilityIds: readonly string[]): string {
  return capabilityIds.length === 0
    ? 'This Session has no directly executable capability for this Skill; use the Uouo Work Agent Task flow.'
    : `Available directly executable capability IDs for this Session: ${capabilityIds.join(', ')}. Use an ID exactly as listed; do not guess or reuse IDs from another tenant or user.`
}

function skillName(id: string): string {
  const slug = id.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 56) || 'skill'
  const suffix = createHash('sha256').update(id).digest('hex').slice(0, 10)
  const name = `uouo-${slug}-${suffix}`
  if (!isSkillName(name)) throw new Error('uouowork: tenant skill id cannot be mapped to a Harness skill name')
  return name
}

function isDirectExecutableCapability(capability: UouoCapabilityCatalog['capabilities'][number]): boolean {
  if (!capability.executable || !DIRECT_EXECUTABLE_CAPABILITY_IDS.has(capability.id)) return false
  return capability.sideEffect === 'read_only'
    ? capability.confirmationPolicy === 'none' && !capability.requiresConfirmation
    : DIRECT_WRITE_CAPABILITY_IDS.has(capability.id)
      && (capability.confirmationPolicy === 'user_confirmation'
        || capability.confirmationPolicy === 'always_user_confirmation'
        || (capability.confirmationPolicy === 'human_approval' && DIRECT_HUMAN_APPROVAL_CAPABILITY_IDS.has(capability.id)))
}

function projectCapabilityReferences(text: string, allowedIds: readonly string[], knownIds: readonly string[]): string {
  const allowed = new Set(allowedIds)
  return [...new Set(knownIds)]
    .filter(id => !allowed.has(id))
    .sort((left, right) => right.length - left.length)
    .reduce((result, id) => result.replaceAll(id, 'the Uouo Work Agent Task operation'), text)
}

function renderInstructions(
  skill: UouoSkill, capabilityIds: readonly string[], allCapabilityIds: readonly string[],
  inputSchemas: ReadonlyMap<string, UouoCapability['inputSchema']>,
  writeCapabilityIds: ReadonlySet<string>,
): string {
  const availableCapabilities = capabilityIds.length === 0 ? '- None' : capabilityIds.map(id => `- ${id}`).join('\n')
  const erpConfirmationGuidance = capabilityIds.some(id => DIRECT_HARNESS_CONFIRMATION_CAPABILITY_IDS.has(id))
    ? [
      '',
      'ERP/Odoo write capabilities listed below are confirmed, approved, deduplicated, and audited inside this Harness Session without creating a Uouo Work Agent Task. Before invoking one, present the exact target, quantities, amounts, and idempotency key to the user and obtain explicit approval; `submit.approved` capabilities require a separate explicit human approval for the submission itself. Keep the same idempotency key for one business action, and on an unknown outcome reconcile with the matching `*.receipt.read` capability instead of submitting again with a new key.',
    ]
    : []
  const supplyChainGuidance = skill.businessDomains?.includes('supply_chain') === true ? [
    'Use `uouowork_supply_chain_receipt_report` only after the user explicitly says a manual purchase or transfer action is complete and supplies the external reference, evidence reference, and note. Never infer completion, invent evidence, or use the tool to execute the external transaction. Uouo Work validates the current decision, approval, handoff, and facts, then records a receipt that remains pending evidence review.',
    'After reporting a receipt, call `uouowork_supply_chain_facts` again to read its current review status. Use `uouowork_task_status` for the Uouo Work Task link; authorized reviewers complete evidence review there.',
    'Use `uouowork_supply_chain_record_create` to link a new replenishment analysis to an owned Task after confirming product/SKU, site, and location. Next call `uouowork_supply_chain_records` and `uouowork_supply_chain_facts`; never invent facts or infer that the user authorized an external order. Existing records can start with the records tool. Replenishment logistics exceptions have three distinct evidence classes: `source_reports_delay` means the source marked the supply delayed; `expected_date_elapsed` means a confirmed supply ETA elapsed; `expected_date_elapsed_unconfirmed` means an unconfirmed supply ETA elapsed. Do not merge these classes or infer a customer SLA breach from an elapsed ETA. Call `uouowork_supply_chain_decision` when the user asks to record or refresh a deterministic replenishment proposal; explain its freshness and blockers and direct the user to review it in Uouo Work. Use `uouowork_supply_chain_transfer_plan` for a user-requested two-location transfer proposal; use Uouo Work’s product, live facts, and transfer rules, preserve blockers, and direct the user to review the proposal there. Never use that tool to approve or execute. Use `uouowork_supply_chain_procurement_plan` only when the user asks for a purchase proposal and Uouo Work has saved a supplier selection for the current fresh replenishment decision. Ask the user to choose whether confirmed inbound reduces the quantity when that policy is unclear; Uouo Work rechecks facts, supplier access, and decision freshness. It creates no RFQ or purchase order. Use `uouowork_supply_chain_transfer_execute` or `uouowork_supply_chain_procurement_execute` only when the user explicitly requests submission after approval and draft preparation are complete in Uouo Work; the Platform verifies actual Workflow approval and the current decision. If the result is unknown, call only that tool’s reconcile action with the returned original idempotency key; do not submit again. Procurement returns a recorded plan and source decision; treat the source decision as historical unless freshness is separately confirmed, and do not treat the plan as current inventory. Preserve missing, stale, conflicting, and synthetic states.',
  ] : []
  return [
    '## Harness capability access',
    '',
    'This Skill provides Uouo Work business guidance. Capability IDs in its source instructions do not grant Harness permission. Call `uouowork_capability` directly with any linked capability ID listed below, including write capabilities, without creating a Uouo Work Agent Task. Before calling a write capability, confirm the exact target, time, participants, and payload with the user; Uouo Work rechecks membership, permissions, input schema, idempotency, and audit on every call.',
    '',
    projectCapabilityReferences(skill.instructions.trim(), capabilityIds, allCapabilityIds),
    '',
    'Directly listed capabilities are executed by `uouowork_capability` in this Harness Session; do not hand them off to the built-in Uouo Work Agent or use `uouowork_task_handoff` / `uouowork_task_continue` for them. Matrix message/group/meeting capabilities require the user to enable Matrix delegation when authorizing Harness; otherwise Uouo Work returns MATRIX_DELEGATION_REQUIRED. Only use `uouowork_task_handoff` for operations whose capability ID is replaced above with "the Uouo Work Agent Task operation" (for example group collaboration requests), and call `uouowork_task_continue` only after the user asks to start or continue. Use `uouowork_task_status` to follow those Tasks and direct users to the exact Task link for review or approval. Never call a capability that is not listed for this Session, and never treat a capability result as human approval.',
    ...supplyChainGuidance,
    ...erpConfirmationGuidance,
    '',
    availableCapabilities,
    ...directCapabilityInputSchemaSection(capabilityIds, writeCapabilityIds, inputSchemas),
  ].join('\n')
}

function directCapabilityInputSchemaSection(
  capabilityIds: readonly string[],
  writeCapabilityIds: ReadonlySet<string>,
  inputSchemas: ReadonlyMap<string, UouoCapability['inputSchema']>,
): string[] {
  const render = (ids: readonly string[], pretty: boolean) => ids.flatMap((id) => {
    const inputSchema = inputSchemas.get(id)
    return inputSchema === undefined ? [] : [
      `### ${id} input schema`,
      '```json',
      JSON.stringify(inputSchema, null, pretty ? 2 : undefined),
      '```',
    ]
  })
  const writeSections = render(capabilityIds.filter(id => writeCapabilityIds.has(id)), true)
  const readSections = render(capabilityIds.filter(id => !writeCapabilityIds.has(id)), false)
  return [
    ...(writeSections.length === 0 ? [] : ['', '## Direct write input schemas', ...writeSections]),
    ...(readSections.length === 0 ? [] : ['', '## Direct read input schemas (exact field names required)', ...readSections]),
  ]
}

function renderCapabilityInstructions(capability: UouoCapability): string {
  const isWrite = capability.sideEffect !== 'read_only'
  return [
    `Use the uouowork_capability tool with capability ID "${capability.id}" to perform this tenant-scoped ${isWrite ? 'write' : 'read'}.`,
    '',
    capability.purpose,
    '',
    `The Host binds the call to the current Harness task tenant. Uouo Work checks membership, permissions, idempotency, and the input schema for every call. ${isWrite
      ? 'Confirm the exact target and payload with the user before calling; do not hand this operation off to the built-in Uouo Work Agent.'
      : 'This capability is read-only.'}`,
    '',
    'Input schema:',
    '```json',
    JSON.stringify(capability.inputSchema, null, 2),
    '```',
  ].join('\n')
}

function parseLocator(value: unknown): SkillLocator | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  if (typeof record.tenantId !== 'string' || typeof record.version !== 'string') return undefined
  if (record.kind === 'skill' && typeof record.skillId === 'string') {
    return { kind: 'skill', tenantId: brandString<UouoTenantId>(record.tenantId), skillId: record.skillId, version: record.version }
  }
  if (record.kind === 'capability' && typeof record.capabilityId === 'string') {
    return { kind: 'capability', tenantId: brandString<UouoTenantId>(record.tenantId), capabilityId: record.capabilityId, version: record.version }
  }
  return undefined
}
