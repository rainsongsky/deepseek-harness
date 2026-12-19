/** Uouo Work wire schemas and request helpers used only by the Host service. */

import type { ServerResponse } from 'node:http'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { isLoopbackHost } from '@deepseek-ai/dsh-host-webserver'
import { z } from 'zod'
import { avatarDataUrlSchema } from './avatar-storage.ts'
import { UouoAccountError } from './error.ts'
import type { UouoAccountPreferences, UouoCapabilityResult, UouoCompletion, UouoJsonValue } from './types.ts'

const jsonValueSchema: z.ZodType<UouoJsonValue> = z.lazy(() => z.union([
  z.string(), z.number(), z.boolean(), z.null(), z.array(jsonValueSchema), z.record(z.string(), jsonValueSchema),
]))

/** Maximum JSON request body accepted by the Harness API. */
export const MAX_API_BODY_BYTES = 8 * 1024 * 1024

const userSchema = z.object({
  id: z.string().min(1), email: z.string(), name: z.string(), matrixUsername: z.string().optional(),
})

/** Validate one Platform token exchange response. */
export const exchangeSchema = z.object({
  success: z.literal(true),
  data: z.object({
    accessToken: z.string().min(1), expiresAt: z.iso.datetime({ offset: true }), tenantId: z.uuid(), user: userSchema,
  }),
})

/** Validate the current platform-backed avatar returned to the account menu. */
export const avatarEnvelopeSchema = z.object({
  success: z.literal(true),
  data: z.object({ avatar: avatarDataUrlSchema.nullable() }).strict(),
}).strict()

/** Validate tenant membership rows returned by the Platform API. */
export const tenantListSchema = z.object({
  success: z.literal(true),
  data: z.object({ tenants: z.array(z.object({
    tenantId: z.string().min(1), name: z.string(), tenantSlug: z.string().optional(), role: z.string().optional(), status: z.string(),
  })) }),
})

const platformErrorEnvelopeSchema = z.object({
  success: z.literal(false),
  error: z.object({ code: z.string().regex(/^[A-Z][A-Z0-9_]{0,79}$/u) }).loose(),
}).loose()

/** Validate the account preferences shared with the Uouo Work account menu. */
export const accountPreferencesSchema: z.ZodType<UouoAccountPreferences> = z.object({
  displayLanguage: z.enum(['en-US', 'zh-CN']).optional(),
  themeMode: z.enum(['system', 'light', 'dark']).optional(),
}).strict()

/** Validate the preference envelope returned by the Harness-only Platform API. */
export const accountPreferencesEnvelopeSchema = z.object({
  success: z.literal(true), data: accountPreferencesSchema,
})

/** Validate a nonempty preference patch before sending it to Uouo Work. */
export const accountPreferencesPatchSchema = accountPreferencesSchema.refine(value => Object.keys(value).length > 0)

/** Read a stable Platform error code without exposing its response message.
 * @param payload - untrusted API response body.
 * @returns validated error code, if present.
 */
export function platformErrorCode(payload: unknown): string | undefined {
  const parsed = platformErrorEnvelopeSchema.safeParse(payload)
  return parsed.success ? parsed.data.error.code : undefined
}

/** Validate the tenant's model catalog, including its default model reference. */
export const modelCatalogSchema = z.object({
  success: z.literal(true),
  data: z.object({
    models: z.array(z.object({
      id: z.uuid(), modelId: z.string().min(1), displayName: z.string().min(1), providerType: z.string(),
      supportsVision: z.boolean(), contextTokens: z.number().int().positive().optional(),
      maxOutputTokens: z.number().int().positive().optional(), temperature: z.number().optional(),
      inputPricePerMillion: z.string().regex(/^(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,6})?$/u).optional(),
      outputPricePerMillion: z.string().regex(/^(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,6})?$/u).optional(), priceCurrency: z.string().optional(),
    })), defaultModelId: z.uuid().nullable(),
  }),
})

/** Validate tenant capabilities, skill instructions, optional business-domain tags, and plugin metadata. */
export const capabilityCatalogSchema = z.object({
  success: z.literal(true),
  data: z.object({
    tenantId: z.string().min(1),
    capabilities: z.array(z.object({
      id: z.string().min(1), version: z.string().min(1), purpose: z.string(),
      sideEffect: z.enum(['read_only', 'draft', 'write', 'external_write']),
      confirmationPolicy: z.enum(['none', 'user_confirmation', 'always_user_confirmation', 'human_approval']),
      requiredPermissions: z.array(z.string()), providerTypes: z.array(z.enum(['internal', 'connector'])),
      executable: z.boolean(), tenantScope: z.enum(['tenant_member', 'tenant_admin']), objectScope: z.string(),
      requiresConfirmation: z.boolean(), inputSchema: z.record(z.string(), jsonValueSchema),
    })),
    skills: z.array(z.object({
      id: z.string().min(1), kind: z.enum(['skill', 'expert', 'plugin']), version: z.string().min(1),
      name: z.string(), description: z.string(), instructions: z.string(), instructionsAvailable: z.boolean(),
      capabilityIds: z.array(z.string()),
      businessDomains: z.array(z.string().min(1).max(80)).max(16).optional(),
      pluginMetadata: z.object({
        dependencies: z.array(z.object({ pluginId: z.string(), version: z.string() })),
        requiredPermissions: z.array(z.string()), riskLevel: z.enum(['low', 'medium', 'high']),
      }).optional(),
    }).refine(skill => skill.instructionsAvailable === (skill.instructions.trim() !== ''))),
  }),
})

/** Validate the generic execute success envelope before selecting its output schema by capability id. */
export const capabilityEnvelopeSchema = z.object({ success: z.literal(true), data: z.unknown() })

/** Validate safe task metadata returned by the Uouo Work Harness Task API. */
export const taskHandoffEnvelopeSchema = z.object({
  success: z.literal(true),
  data: z.object({
    task_id: z.uuid(), title: z.string(),
    status: z.enum(['draft', 'running', 'waiting_user', 'waiting_approval', 'waiting_event', 'completed', 'failed', 'cancelled', 'archived']),
    created_at: z.iso.datetime({ offset: true }), updated_at: z.iso.datetime({ offset: true }),
    domain: z.enum(['schedule', 'meeting', 'message', 'group', 'workflow', 'product', 'partner', 'supply_chain']).optional(),
    plan: z.object({ version: z.number().int().positive(), status: z.enum(['proposed', 'approved', 'rejected', 'superseded']), step_count: z.number().int().nonnegative() }).strict().nullable().optional(),
    run_status: z.enum(['planning', 'running', 'waiting_user', 'waiting_approval', 'waiting_event', 'completed', 'failed', 'cancelled', 'timed_out']).nullable().optional(),
    approval: z.object({ status: z.literal('pending'), scope: z.enum(['plan', 'action']) }).strict().nullable().optional(),
    activity: z.object({
      outcomes: z.array(z.object({
        type: z.enum(['result_summary', 'error']), summary: z.string().max(1200), created_at: z.iso.datetime({ offset: true }),
      }).strict()).max(5),
      receipts: z.array(z.object({
        system: z.string().max(120), document_number: z.string().max(160), status: z.string().max(120),
        occurred_at: z.iso.datetime({ offset: true }),
      }).strict()).max(5),
    }).strict().optional(),
  }).strict(),
}).strict().superRefine((envelope, context) => {
  const approval = envelope.data.approval
  if (approval === undefined || approval === null) return
  if (envelope.data.status !== 'waiting_approval') {
    context.addIssue({ code: 'custom', path: ['data', 'approval'], message: 'Pending approval requires a waiting_approval Task.' })
    return
  }
  if (approval.scope === 'plan' && envelope.data.plan?.status !== 'proposed') {
    context.addIssue({ code: 'custom', path: ['data', 'approval', 'scope'], message: 'Plan approval requires a proposed plan.' })
  }
  if (approval.scope === 'action' && envelope.data.plan?.status === 'proposed') {
    context.addIssue({ code: 'custom', path: ['data', 'approval', 'scope'], message: 'Action approval requires a plan that is no longer proposed.' })
  }
})

/** Validate one supply-chain fact response from an owned Uouo Work Task record. */
const supplyChainFactsDataSchema = z.object({
  scenario: z.enum(['inventory_replenishment', 'inventory_transfer', 'procurement']),
  source: z.enum(['live_replenishment_facts', 'live_transfer_facts', 'recorded_procurement_plan']),
  synthetic: z.boolean(), evaluatedAt: z.iso.datetime({ offset: true }).optional(),
  supplyChain: z.record(z.string(), jsonValueSchema).nullable().optional(),
  calculation: z.record(z.string(), jsonValueSchema).optional(),
  sandboxScenario: z.record(z.string(), jsonValueSchema).nullable().optional(),
  syntheticReservation: z.record(z.string(), jsonValueSchema).nullable().optional(),
  decisionFreshness: z.object({ decisionEventId: z.string().min(1), matchesCurrentFacts: z.boolean() }).strict().nullable().optional(),
  facts: z.record(z.string(), jsonValueSchema).optional(),
  plan: z.record(z.string(), jsonValueSchema).optional(),
  sourceDecision: z.object({ eventId: z.string().min(1), status: z.string().max(80),
    decisionVersion: z.number().int().positive().nullable(), freshness: z.literal('recorded_not_revalidated') }).strict().nullable().optional(),
  approval: z.object({ workflowInstanceId: z.number().int().positive().nullable(), decisionEventId: z.string().min(1),
    workflowStatus: z.string().max(80), approved: z.boolean().nullable() }).strict().nullable().optional(),
  handoff: z.object({ mode: z.string().max(80), status: z.literal('created'), occurredAt: z.iso.datetime({ offset: true }) })
    .strict().nullable().optional(),
  receipt: z.object({ status: z.string().max(80), phase: z.enum(['manual', 'submit', 'unknown']),
    externalReference: z.string().max(200).nullable(), occurredAt: z.iso.datetime({ offset: true }),
    reviewStatus: z.enum(['pending_review', 'needs_evidence', 'verified', 'rejected']).nullable() }).strict().nullable().optional(),
  currentInventoryIncluded: z.boolean().optional(),
}).strict().superRefine((data, context) => {
  const expectedSource = {
    inventory_replenishment: 'live_replenishment_facts',
    inventory_transfer: 'live_transfer_facts',
    procurement: 'recorded_procurement_plan',
  }[data.scenario]
  if (data.source !== expectedSource) {
    context.addIssue({ code: 'custom', path: ['source'], message: 'Supply-chain scenario and source must agree.' })
  }
  const requiredFields = data.scenario === 'inventory_replenishment'
    ? ['supplyChain', 'calculation', 'sandboxScenario', 'syntheticReservation', 'decisionFreshness'] as const
    : data.scenario === 'inventory_transfer'
      ? ['evaluatedAt', 'facts', 'calculation', 'decisionFreshness'] as const
      : ['plan', 'sourceDecision', 'currentInventoryIncluded'] as const
  for (const field of requiredFields) {
    if (data[field] === undefined) {
      context.addIssue({ code: 'custom', path: [field], message: `Supply-chain ${data.scenario} response requires ${field}.` })
    }
  }
  if (data.scenario === 'procurement' && data.currentInventoryIncluded !== false) {
    context.addIssue({ code: 'custom', path: ['currentInventoryIncluded'], message: 'A recorded procurement plan cannot claim current inventory.' })
  }
})

/** Validate the scenario-specific facts projection returned for an owned Uouo Work Task record. */
export const supplyChainFactsEnvelopeSchema = z.object({
  code: z.literal(0), message: z.string(), data: supplyChainFactsDataSchema,
}).strict()

/** Validate the bounded deterministic decision proposal returned for an owned Task record. */
export const supplyChainDecisionEnvelopeSchema = z.object({
  code: z.literal(0), message: z.string(), data: z.object({
    decisionEventId: z.uuid(), type: z.enum(['decision.proposed', 'decision.revised']),
    decisionVersion: z.number().int().positive(), status: z.string().max(80), synthetic: z.boolean(),
    capturedAt: z.iso.datetime({ offset: true }), blockers: z.array(z.string().max(120)).max(20),
    calculation: z.record(z.string(), jsonValueSchema), reviewRequired: z.literal(true),
  }).strict(),
}).strict()

/** Validate a bounded two-location transfer proposal from the Uouo Work rules service. */
export const supplyChainTransferProposalEnvelopeSchema = z.object({
  code: z.literal(0), message: z.string(), data: z.object({
    record: z.object({ id: z.uuid(), scenario: z.literal('inventory_transfer'), sku: z.string().max(120),
      productId: z.uuid(), variantId: z.uuid(), siteCode: z.string().max(120), synthetic: z.boolean() }).strict(),
    facts: z.record(z.string(), jsonValueSchema), calculation: z.record(z.string(), jsonValueSchema),
    decision: z.object({ decisionEventId: z.uuid(), type: z.enum(['decision.proposed', 'decision.revised']),
      decisionVersion: z.number().int().positive(), status: z.string().max(80), synthetic: z.boolean(),
      blockers: z.array(z.string().max(120)).max(20), reviewRequired: z.literal(true) }).strict(),
  }).strict(),
}).strict()

/** Validate the bounded status projection from an approved transfer submit or reconciliation. */
export const supplyChainTransferExecutionEnvelopeSchema = z.object({
  code: z.literal(0), message: z.string(), data: z.object({
    action: z.enum(['submit', 'reconcile']), status: z.string().max(80), decisionEventId: z.uuid(),
    phase: z.enum(['submit', 'reconcile']), idempotencyKey: z.string().regex(/^[a-f0-9]{64}$/u),
    externalReference: z.string().max(255).nullable(), occurredAt: z.iso.datetime({ offset: true }),
    reviewRequired: z.literal(false),
  }).strict(),
}).strict()

/** Validate bounded Uouo Work procurement execution status without event contents. */
export const supplyChainProcurementExecutionEnvelopeSchema = z.object({
  code: z.literal(0), message: z.string(), data: z.object({
    action: z.enum(['submit', 'reconcile']), status: z.string().max(80), decisionEventId: z.uuid(),
    phase: z.literal('submit'), idempotencyKey: z.string().regex(/^[a-f0-9]{64}$/u),
    externalReference: z.string().max(255).nullable(), occurredAt: z.iso.datetime({ offset: true }),
    reviewRequired: z.literal(false),
  }).strict(),
}).strict()

/** Validate the safe pending-review summary for a user-reported manual supply-chain action. */
export const supplyChainExecutionReceiptEnvelopeSchema = z.object({
  code: z.literal(0), message: z.string(), data: z.object({
    receiptId: z.uuid(), decisionEventId: z.uuid(),
    actionType: z.enum(['purchase_order_reported', 'inventory_transfer_reported', 'other']),
    externalReference: z.string().max(200), reviewStatus: z.enum(['pending_review', 'needs_evidence', 'verified', 'rejected']),
    occurredAt: z.iso.datetime({ offset: true }), reviewRequired: z.boolean(),
  }).strict().superRefine((data, context) => {
    const reviewRequired = data.reviewStatus === 'pending_review' || data.reviewStatus === 'needs_evidence'
    if (data.reviewRequired !== reviewRequired) {
      context.addIssue({ code: 'custom', path: ['reviewRequired'], message: 'Receipt review status and reviewRequired must agree.' })
    }
  }),
}).strict()

/** Validate the bounded Uouo Work procurement proposal without decision event contents. */
export const supplyChainProcurementProposalEnvelopeSchema = z.object({
  code: z.literal(0), message: z.string(), data: z.object({
    record: z.object({ id: z.uuid(), scenario: z.literal('procurement'), sku: z.string().max(120),
      productId: z.uuid(), variantId: z.uuid(), siteCode: z.string().max(120), synthetic: z.boolean() }).strict(),
    decision: z.object({ decisionEventId: z.uuid(), type: z.enum(['decision.proposed', 'decision.revised']),
      decisionVersion: z.number().int().positive(), status: z.string().max(80), synthetic: z.boolean(),
      blockers: z.array(z.string().max(120)).max(20), reviewRequired: z.literal(true) }).strict(),
    source: z.object({ recordId: z.uuid(), decisionEventId: z.uuid() }).strict(),
    quantity: z.object({ value: z.number().positive(), unit: z.string().min(1).max(120) }).strict(),
    quantityBasis: z.enum(['with_confirmed_inbound', 'without_inbound']),
    supplier: z.object({ id: z.uuid(), name: z.string().max(255) }).strict(),
  }).strict(),
}).strict()

/** Validate task-scoped supply-chain record summaries without execution events. */
export const supplyChainRecordsEnvelopeSchema = z.object({
  code: z.literal(0), message: z.string(), data: z.object({
    total: z.number().int().nonnegative(),
    records: z.array(z.object({
      id: z.uuid(), scenario: z.enum(['inventory_replenishment', 'inventory_transfer', 'procurement']),
      title: z.string(), sku: z.string(), productId: z.uuid(), variantId: z.uuid(), siteCode: z.string(),
      locationId: z.string(), synthetic: z.boolean(),
      source: z.discriminatedUnion('kind', [z.object({ kind: z.literal('user_input') }).strict(),
        z.object({ kind: z.literal('task_message'), request_ref: z.string().regex(/^[a-f0-9]{64}$/u) }).strict()]),
      createdAt: z.iso.datetime({ offset: true }), updatedAt: z.iso.datetime({ offset: true }),
    }).strict()).max(100),
  }).strict(),
}).strict()

/** Validate creation or idempotent reuse of a Task-linked replenishment record. */
export const supplyChainRecordCreateEnvelopeSchema = z.object({
  code: z.literal(0), message: z.string(), data: z.object({
    created: z.boolean(),
    record: z.object({
      id: z.uuid(), scenario: z.literal('inventory_replenishment'), title: z.string(), sku: z.string(),
      productId: z.uuid(), variantId: z.uuid(), siteCode: z.string(), locationId: z.string(), synthetic: z.boolean(),
      source: z.discriminatedUnion('kind', [z.object({ kind: z.literal('user_input') }).strict(),
        z.object({ kind: z.literal('task_message'), request_ref: z.string().regex(/^[a-f0-9]{64}$/u) }).strict()]),
      createdAt: z.iso.datetime({ offset: true }), updatedAt: z.iso.datetime({ offset: true }),
    }).strict(),
  }).strict(),
}).strict()

/** Close a Uouo Work Agent event stream without exposing its private event frames to Harness.
 * @param response - successful response from the Agent Task message endpoint.
 * @returns whether the response has the expected event-stream content type.
 */
export async function discardTaskMessageEventStream(response: Response): Promise<boolean> {
  const contentType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  if (contentType !== 'text/event-stream') return false
  await response.body?.cancel()
  return true
}

/** Derive a bounded idempotency key for one Harness Task message.
 * @param sessionId - Harness Session that owns the request.
 * @param taskId - Uouo Work Task receiving the message.
 * @param requestId - stable Harness tool call identifier.
 * @returns a fixed-length key scoped to the Session, Task, and tool call.
 */
export function taskMessageIdempotencyKey(sessionId: string, taskId: string, requestId: string): string {
  const digest = createHash('sha256').update(`${sessionId}:${taskId}:${requestId}`).digest('hex')
  return `harness:${digest}`
}

/** Validate a confirmed or already-invalidated bearer revocation response. */
export const revokeSchema = z.object({ success: z.literal(true), data: z.object({ revoked: z.literal(true) }) })

/** Validate completion text, tool calls, and provider usage. */
export const completionSchema = z.object({
  success: z.literal(true),
  data: z.object({
    text: z.string(), model: z.string(), requestId: z.string().optional(),
    usage: z.object({
      inputTokens: z.number().nonnegative().optional(), outputTokens: z.number().nonnegative().optional(),
      totalTokens: z.number().nonnegative().optional(),
    }).optional(),
    toolCalls: z.array(z.object({ id: z.string().min(1), name: z.string().min(1), arguments: z.string() })).optional(),
  }),
})

const productSearchDataSchema = z.object({
  total: z.number().int().nonnegative(),
  records: z.array(z.object({
    product_id: z.uuid(), variant_id: z.uuid(), code: z.string(), name: z.string(), kind: z.enum(['goods', 'service']),
    specification: z.string().nullable(), sku: z.string(), unit_code: z.string(), unit_name: z.string(),
  })),
})
const externalProductSearchDataSchema = z.object({
  total: z.number().int().nonnegative(),
  records: z.array(z.object({
    id: z.number().int().positive(), name: z.string(), defaultCode: z.string(), barcode: z.string(),
    unitId: z.number().int().positive().nullable(), unitName: z.string(), active: z.boolean(), saleOk: z.boolean(),
    purchaseOk: z.boolean(), listPrice: z.number().nullable(), updatedAt: z.string(),
  })),
})
const externalContactSearchDataSchema = z.object({
  total: z.number().int().nonnegative(),
  records: z.array(z.object({
    id: z.number().int().positive(), name: z.string(), displayName: z.string(), email: z.string(), phone: z.string(),
    mobile: z.string(), isCompany: z.boolean(),
  })),
})
const scheduleSearchDataSchema = z.object({
  records: z.array(z.object({
    scheduleId: z.uuid(), title: z.string().max(200), scheduleType: z.enum(['followup', 'visit', 'meeting', 'trip', 'other', 'custom']),
    startsAt: z.iso.datetime(), endsAt: z.iso.datetime().nullable(), timezone: z.string().max(64),
    partnerId: z.uuid().nullable(), partnerName: z.string().nullable(), status: z.enum(['scheduled', 'completed', 'cancelled']),
    participantCount: z.number().int().nonnegative(), updatedAt: z.iso.datetime(),
    occurrenceDate: z.iso.date().optional(), localStartsAt: z.string().max(40).optional(),
    localEndsAt: z.string().max(40).nullable().optional(),
  }).strict()).max(50),
  total: z.number().int().nonnegative(), limit: z.number().int().min(1).max(50), offset: z.number().int().min(0),
  queryContext: z.object({ asOf: z.iso.datetime(), timezone: z.string().max(80).nullable() }).strict(),
}).strict()
const calendarConflictDataSchema = z.object({
  conflicts: z.array(z.object({
    startsAt: z.iso.datetime({ offset: true }), endsAt: z.iso.datetime({ offset: true }), allDay: z.boolean(),
  }).strict()).max(500),
}).strict()
const partnerSearchDataSchema = z.object({
  records: z.array(z.object({
    id: z.uuid(), name: z.string().max(200), code: z.string().nullable(),
    roles: z.array(z.enum(['customer', 'supplier', 'bank', 'other'])),
    status: z.enum(['prospect', 'active', 'inactive']),
  }).strict()).max(50),
  total: z.number().int().nonnegative(), limit: z.number().int().min(1).max(50), offset: z.number().int().min(0),
}).strict()
const workflowSearchDataSchema = z.object({
  records: z.array(z.object({
    templateId: z.number().int().positive(), name: z.string().max(200), description: z.string().max(1000),
    objectModel: z.enum(['res.partner', 'crm.lead', 'platform.partner']), scope: z.enum(['system', 'tenant']),
    status: z.enum(['draft', 'active', 'archived']), version: z.number().int().nonnegative(),
  }).strict()).max(50),
  total: z.number().int().nonnegative(), limit: z.number().int().min(1).max(50), offset: z.number().int().min(0),
}).strict()
const internalProductSearchDataSchema = z.object({
  total: z.number().int().nonnegative(),
  records: z.array(z.object({
    id: z.uuid(), code: z.string(), name: z.string().max(200), kind: z.enum(['goods', 'service']),
    specification: z.string().nullable(), sku: z.string(), unit: z.string(),
  }).strict()).max(50),
  limit: z.number().int().min(1).max(50), offset: z.number().int().min(0),
}).strict()

/** Validate an inference response and remove optional undefined fields from its public value.
 * @param data - schema-validated response data from the Platform API.
 * @returns the account service's completion value.
 */
export function completionValue(data: z.infer<typeof completionSchema>['data']): UouoCompletion {
  return {
    text: data.text,
    model: data.model,
    ...(data.requestId === undefined ? {} : { requestId: data.requestId }),
    ...(data.usage === undefined ? {} : { usage: {
      ...(data.usage.inputTokens === undefined ? {} : { inputTokens: data.usage.inputTokens }),
      ...(data.usage.outputTokens === undefined ? {} : { outputTokens: data.usage.outputTokens }),
      ...(data.usage.totalTokens === undefined ? {} : { totalTokens: data.usage.totalTokens }),
    } }),
    ...(data.toolCalls === undefined ? {} : { toolCalls: data.toolCalls.map(call => ({
      id: call.id, name: call.name, arguments: call.arguments,
    })) }),
  }
}

/** Parse one first-party read-only result into its capability-specific union member.
 * @param capabilityId - registered capability whose output is being parsed.
 * @param payload - untrusted capability output from Uouo Work.
 * @returns validated capability output.
 * @throws UouoAccountError when the output type is unsupported or invalid.
 */
export function parseCapabilityResult(capabilityId: string, payload: unknown): UouoCapabilityResult {
  switch (capabilityId) {
    case 'product.search': {
      const parsed = productSearchDataSchema.safeParse(payload)
      if (!parsed.success) break
      return { capabilityId, kind: 'product-search', ...parsed.data }
    }
    case 'product.external.search': {
      const parsed = externalProductSearchDataSchema.safeParse(payload)
      if (!parsed.success) break
      return { capabilityId, kind: 'external-product-search', ...parsed.data }
    }
    case 'customer.external.search':
    case 'supplier.external.search': {
      const parsed = externalContactSearchDataSchema.safeParse(payload)
      if (!parsed.success) break
      return { capabilityId, kind: 'external-contact-search', ...parsed.data }
    }
    case 'business.schedules.search': {
      const parsed = scheduleSearchDataSchema.safeParse(payload)
      if (!parsed.success) break
      return {
        capabilityId, kind: 'schedule-search',
        total: parsed.data.total, limit: parsed.data.limit, offset: parsed.data.offset,
        queryContext: parsed.data.queryContext,
        records: parsed.data.records.map(record => ({
          scheduleId: record.scheduleId, title: record.title, scheduleType: record.scheduleType,
          startsAt: record.startsAt, endsAt: record.endsAt, timezone: record.timezone,
          partnerId: record.partnerId, partnerName: record.partnerName, status: record.status,
          participantCount: record.participantCount, updatedAt: record.updatedAt,
          ...(record.occurrenceDate === undefined ? {} : { occurrenceDate: record.occurrenceDate }),
          ...(record.localStartsAt === undefined ? {} : { localStartsAt: record.localStartsAt }),
          ...(record.localEndsAt === undefined ? {} : { localEndsAt: record.localEndsAt }),
        })),
      }
    }
    case 'calendar.conflicts.read': {
      const parsed = calendarConflictDataSchema.safeParse(payload)
      if (!parsed.success) break
      return { capabilityId, kind: 'calendar-conflicts', conflicts: parsed.data.conflicts }
    }
    case 'business.partners.search': {
      const parsed = partnerSearchDataSchema.safeParse(payload)
      if (!parsed.success) break
      return { capabilityId, kind: 'partner-search', ...parsed.data }
    }
    case 'business.workflows.search': {
      const parsed = workflowSearchDataSchema.safeParse(payload)
      if (!parsed.success) break
      return { capabilityId, kind: 'workflow-search', ...parsed.data }
    }
    case 'business.products.search': {
      const parsed = internalProductSearchDataSchema.safeParse(payload)
      if (!parsed.success) break
      return { capabilityId, kind: 'internal-product-search', ...parsed.data }
    }
    default:
      throw new UouoAccountError('This capability does not have a supported read-only result type.', 'UOUO_CAPABILITY_NOT_IMPLEMENTED')
  }
  throw new UouoAccountError('Uouo Work returned an invalid capability result.', 'UOUO_RESPONSE_INVALID')
}

/** Validate and normalize the Platform origin used for all requests.
 * @param value - configured origin.
 * @param allowLoopbackHttp - whether HTTP is permitted for loopback development.
 * @returns normalized origin without a path, query, or fragment.
 * @throws Error when the value is not an allowed origin.
 */
export function resolveOrigin(value: string, allowLoopbackHttp: boolean): string {
  const url = new URL(value)
  const loopbackHttp = url.protocol === 'http:' && allowLoopbackHttp && isLoopback(url.hostname)
  if ((!loopbackHttp && url.protocol !== 'https:') || url.username || url.password
    || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('uouowork-account: uouoOrigin must be an HTTPS origin, or enabled loopback HTTP, without credentials, path, query, or fragment')
  }
  return url.origin
}

/** Whether a URL host is an IPv4 or IPv6 loopback literal or localhost.
 * @param host - URL hostname, optionally bracketed for IPv6.
 * @returns true for localhost or an IP loopback literal.
 */
export function isLoopback(host: string): boolean {
  const normalized = host.toLowerCase().replace(/^\[|\]$/g, '')
  return normalized === 'localhost' || isLoopbackHost(normalized)
}

/** Compare two OAuth state values without a length-dependent comparison path.
 * @param left - received state value, or null when missing.
 * @param right - expected state value.
 * @returns true only when both encoded values match.
 */
export function sameSecret(left: string | null, right: string): boolean {
  if (left === null) return false
  const leftBytes = Buffer.from(left)
  const rightBytes = Buffer.from(right)
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes)
}

/** Build bearer request headers without exposing the token outside Host code.
 * @param token - Host-held bearer for the configured Uouo origin.
 * @returns headers for an authenticated JSON API request.
 */
export function bearerHeaders(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}`, accept: 'application/json' }
}

/** Serialize one JSON request and enforce the API's 8 MiB body limit.
 * @param value - JSON request object.
 * @returns serialized request body.
 * @throws UouoAccountError when serialization fails or exceeds the body limit.
 */
export function encodeApiBody(value: object): string {
  let body: string
  try { body = JSON.stringify(value) }
  catch (error) { throw new UouoAccountError('The Uouo Work request is not JSON serializable.', 'UOUO_REQUEST_INVALID', { cause: error }) }
  if (Buffer.byteLength(body) > MAX_API_BODY_BYTES) {
    throw new UouoAccountError('The Uouo Work request exceeds the 8 MiB API limit.', 'UOUO_REQUEST_TOO_LARGE')
  }
  return body
}

/** Read the bearer from a request header map when handling an authenticated 401.
 * @param headers - request headers supplied by Fetch.
 * @returns bearer value when the authorization header uses the Bearer scheme.
 */
export function authorizationToken(headers: HeadersInit | undefined): string | undefined {
  const value = new Headers(headers).get('authorization')
  return value?.startsWith('Bearer ') === true ? value.slice('Bearer '.length) : undefined
}

/** Return an exception's class name without logging its message or attached request data.
 * @param error - thrown value from an operation.
 * @returns error class name, or a stable marker for non-Error rejections.
 */
export function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'non-error rejection'
}

/** Complete a local OAuth callback without rendering the code or state.
 * @param response - local HTTP callback response.
 * @param status - HTTP status to send.
 * @param message - plain-text callback message.
 * @returns nothing; ends the callback response.
 */
export function writeCallback(response: ServerResponse, status: number, message: string): void {
  response.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
    'x-content-type-options': 'nosniff',
  })
  response.end(message)
}

/** Return a successful Web OAuth callback to the advertised app root and close its tab when possible.
 * @param response - callback response.
 * @param returnUrl - Host-derived advertised Web root with no query or fragment.
 * @returns nothing; writes a no-store HTML response with a nonce-bound close script and fallback link.
 */
export function writeSuccessfulCallback(response: ServerResponse, returnUrl: string): void {
  const nonce = randomBytes(18).toString('base64')
  const safeHref = escapeHtmlAttribute(returnUrl)
  const safeScriptUrl = JSON.stringify(returnUrl).replaceAll('<', '\\u003c')
  response.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'`,
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
  })
  response.end(`<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>返回 DSH</title></head>
<body>
<main><h1>登录结果已返回 DSH</h1><p>此窗口正在自动关闭。如未关闭，请切回 DSH 窗口。</p><p><a href="${safeHref}">返回 DSH</a></p></main>
<script nonce="${nonce}">history.replaceState(null, '', ${safeScriptUrl});window.close();</script>
</body>
</html>`)
}

function escapeHtmlAttribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}
