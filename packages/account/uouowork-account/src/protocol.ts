/** Uouo Work wire schemas and request helpers used only by the Host service. */

import type { ServerResponse } from 'node:http'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import { isLoopbackHost } from '@deepseek-ai/dsh-host-webserver'
import { z } from 'zod'
import { avatarDataUrlSchema } from './avatar-storage.ts'
import { UouoAccountError } from './error.ts'
import type { UouoAccountPreferences, UouoCapabilityResult, UouoCompletion, UouoDirectWriteCapabilityId, UouoHostConnection, UouoHostDirectory, UouoHostLinkChallenge, UouoJsonValue } from './types.ts'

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

const hostConnectionSchema: z.ZodType<UouoHostConnection> = z.object({
  id: z.uuid().transform(value => brandString<UouoHostConnection['id']>(value)),
  name: z.string().min(1).max(100), endpoint: z.url(), kind: z.enum(['cloud', 'desktop']),
  updatedAt: z.iso.datetime({ offset: true }),
}).strict()

/** Validate the tenant's linked Host directory response. */
export const hostDirectoryEnvelopeSchema: z.ZodType<{ success: true; data: UouoHostDirectory }> = z.object({
  success: z.literal(true),
  data: z.object({
    hosts: z.array(hostConnectionSchema),
    activeHostId: z.uuid().transform(value => brandString<NonNullable<UouoHostDirectory['activeHostId']>>(value)).nullable(),
  }).strict(),
}).strict()

/** Validate a linked Host response. */
export const hostConnectionEnvelopeSchema: z.ZodType<{ success: true; data: UouoHostConnection }> = z.object({
  success: z.literal(true), data: hostConnectionSchema,
}).strict()

/** Validate a short-lived Host-link challenge returned by Uouo Work. */
export const hostLinkChallengeEnvelopeSchema: z.ZodType<{ success: true; data: UouoHostLinkChallenge }> = z.object({
  success: z.literal(true),
  data: z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/u), expiresAt: z.iso.datetime({ offset: true }) }).strict(),
}).strict()

/** Validate a single-use Office session grant returned to the Desktop Host. */
export const officeSessionHandoffEnvelopeSchema = z.object({
  success: z.literal(true),
  data: z.object({
    ticket: z.string().regex(/^[A-Za-z0-9_-]{43}$/u),
    verifier: z.string().regex(/^[A-Za-z0-9_-]{43}$/u),
    expiresAt: z.iso.datetime({ offset: true }),
  }).strict(),
}).strict()

/** Validate an active Host response. */
export const activeHostEnvelopeSchema = z.object({
  success: z.literal(true), data: z.object({ activeHostId: z.uuid() }).strict(),
}).strict()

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
  queryContext: z.object({
    asOf: z.iso.datetime(), timezone: z.string().max(80).nullable(),
    startDate: z.iso.date().optional(), endDate: z.iso.date().optional(),
  }).strict(),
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

/** Canonical `uouowork.<domain>.<action>` ID -> registered internal Uouo Work capability ID.
 * Mirrors `CAPABILITY_ID_ALIASES` in `server/domain/capabilityNaming.ts` of uouo.work.chat.
 */
export const LEGACY_CAPABILITY_ID_BY_CANONICAL: Readonly<Record<string, string>> = Object.freeze({
  'uouowork.activity.create': 'activity.create',
  'uouowork.activity.list': 'activity.list',
  'uouowork.agent.delegate_readonly': 'agent.delegate.readonly',
  'uouowork.app.draft_inspect': 'app.draft.inspect',
  'uouowork.app.draft_write': 'app.draft.write',
  'uouowork.automation.create': 'business.automations.create',
  'uouowork.automation.delete': 'business.automations.delete',
  'uouowork.automation.detail': 'business.automations.detail',
  'uouowork.automation.search': 'business.automations.search',
  'uouowork.automation.update': 'business.automations.update',
  'uouowork.browser.interact': 'browser.interact',
  'uouowork.browser.local_interact': 'browser.local.interact',
  'uouowork.browser.local_read': 'browser.local.read',
  'uouowork.browser.qa_run': 'browser.qa.run',
  'uouowork.browser.qa_session_adaptive': 'browser.qa.session.adaptive',
  'uouowork.browser.qa_session_run': 'browser.qa.session.run',
  'uouowork.browser.run': 'browser.run',
  'uouowork.calendar.conflicts_read': 'calendar.conflicts.read',
  'uouowork.calendar.meeting_create': 'calendar.meeting.create',
  'uouowork.crm.activity_create': 'crm.activity.create',
  'uouowork.crm.activity_list': 'crm.activity.list',
  'uouowork.crm.lead_read': 'crm.lead.read',
  'uouowork.crm.lead_search': 'crm.lead.search',
  'uouowork.department.archive': 'business.departments.archive',
  'uouowork.department.create': 'business.departments.create',
  'uouowork.department.detail': 'business.departments.detail',
  'uouowork.department.search': 'business.departments.search',
  'uouowork.department.update': 'business.departments.update',
  'uouowork.erp.draft_sync': 'erp.draft.sync',
  'uouowork.finance.invoice_draft_prepare': 'finance.invoice.draft.prepare',
  'uouowork.finance.invoice_draft_read': 'finance.invoice.draft.read',
  'uouowork.finance.invoice_receipt_read': 'finance.invoice.receipt.read',
  'uouowork.finance.invoice_submit_approved': 'finance.invoice.submit.approved',
  'uouowork.finance.payment_draft_prepare': 'finance.payment.draft.prepare',
  'uouowork.finance.payment_draft_read': 'finance.payment.draft.read',
  'uouowork.finance.payment_receipt_read': 'finance.payment.receipt.read',
  'uouowork.finance.payment_submit_approved': 'finance.payment.submit.approved',
  'uouowork.google.docs_read': 'google.docs.read',
  'uouowork.google.drive_search': 'google.drive.search',
  'uouowork.google.mail_read': 'google.mail.read',
  'uouowork.google.mail_search': 'google.mail.search',
  'uouowork.group.create': 'group.create',
  'uouowork.group.dissolve': 'group.dissolve',
  'uouowork.group.leave': 'group.leave',
  'uouowork.group.list': 'group.list',
  'uouowork.group.members_invite': 'group.members.invite',
  'uouowork.group.members_remove': 'group.members.remove',
  'uouowork.group.members_status_read': 'group.members.status.read',
  'uouowork.group.public_join': 'group.public.join',
  'uouowork.group.public_search': 'group.public.search',
  'uouowork.group.read': 'group.read',
  'uouowork.group.request_create': 'group.request.create',
  'uouowork.group.update': 'group.update',
  'uouowork.help.docs_search': 'help.docs.search',
  'uouowork.human.handoff_create': 'human.handoff.create',
  'uouowork.image.generate': 'image.generate',
  'uouowork.internal.demand_case_create': 'internal.demand_case.create',
  'uouowork.internal.quote_draft_create': 'internal.quote_draft.create',
  'uouowork.inventory.adjustment_draft_prepare': 'inventory.adjustment.draft.prepare',
  'uouowork.inventory.adjustment_draft_read': 'inventory.adjustment.draft.read',
  'uouowork.inventory.adjustment_receipt_read': 'inventory.adjustment.receipt.read',
  'uouowork.inventory.adjustment_submit_approved': 'inventory.adjustment.submit.approved',
  'uouowork.inventory.delivery_create': 'inventory.delivery.create',
  'uouowork.inventory.delivery_draft_prepare': 'inventory.delivery.draft.prepare',
  'uouowork.inventory.delivery_draft_read': 'inventory.delivery.draft.read',
  'uouowork.inventory.delivery_receipt_read': 'inventory.delivery.receipt.read',
  'uouowork.inventory.delivery_submit_approved': 'inventory.delivery.submit.approved',
  'uouowork.inventory.inbound_draft_prepare': 'inventory.inbound.draft.prepare',
  'uouowork.inventory.inbound_draft_read': 'inventory.inbound.draft.read',
  'uouowork.inventory.inbound_receipt_read': 'inventory.inbound.receipt.read',
  'uouowork.inventory.inbound_submit_approved': 'inventory.inbound.submit.approved',
  'uouowork.inventory.move_search': 'inventory.move.search',
  'uouowork.inventory.stock_read': 'inventory.stock.read',
  'uouowork.inventory.stock_search': 'inventory.stock.search',
  'uouowork.inventory.transfer_draft_create': 'inventory.transfer.draft.create',
  'uouowork.inventory.transfer_draft_read': 'inventory.transfer.draft.read',
  'uouowork.inventory.transfer_receipt_read': 'inventory.transfer.receipt.read',
  'uouowork.inventory.transfer_submit_approved': 'inventory.transfer.submit.approved',
  'uouowork.knowledge.bases_list': 'knowledge.bases.list',
  'uouowork.knowledge.document_read': 'knowledge.document.read',
  'uouowork.knowledge.documents_list': 'knowledge.documents.list',
  'uouowork.knowledge.search': 'knowledge.search',
  'uouowork.manufacturing.bom_read': 'manufacturing.bom.read',
  'uouowork.manufacturing.bom_search': 'manufacturing.bom.search',
  'uouowork.manufacturing.production_draft_prepare': 'manufacturing.production.draft.prepare',
  'uouowork.manufacturing.production_draft_read': 'manufacturing.production.draft.read',
  'uouowork.manufacturing.production_receipt_read': 'manufacturing.production.receipt.read',
  'uouowork.manufacturing.production_submit_approved': 'manufacturing.production.submit.approved',
  'uouowork.master.customer_search': 'master.customer.search',
  'uouowork.master.location_search': 'master.location.search',
  'uouowork.master.partner_read': 'master.partner.read',
  'uouowork.master.product_read': 'master.product.read',
  'uouowork.master.product_search': 'master.product.search',
  'uouowork.master.supplier_search': 'master.supplier.search',
  'uouowork.master.uom_list': 'master.uom.list',
  'uouowork.master.warehouse_search': 'master.warehouse.search',
  'uouowork.mcp.invoke': 'mcp.invoke',
  'uouowork.meeting.create': 'video.meeting.create',
  'uouowork.member.detail': 'business.members.detail',
  'uouowork.member.invite': 'business.members.invite',
  'uouowork.member.remove': 'business.members.remove',
  'uouowork.member.search': 'business.members.search',
  'uouowork.member.update': 'business.members.update',
  'uouowork.organization.summary': 'business.organization.summary',
  'uouowork.message.unread_list': 'room.unread.list',
  'uouowork.message.group_filter': 'room.group.filter',
  'uouowork.message.broadcast': 'room.message.broadcast',
  'uouowork.message.edit': 'room.message.edit',
  'uouowork.message.redact': 'room.message.redact',
  'uouowork.message.search': 'room.messages.search',
  'uouowork.message.selected_context_read': 'platform.selected_context.read',
  'uouowork.message.send': 'room.message.send',
  'uouowork.microsoft.drive_read': 'microsoft.drive.read',
  'uouowork.microsoft.drive_search': 'microsoft.drive.search',
  'uouowork.microsoft.mail_read': 'microsoft.mail.read',
  'uouowork.microsoft.mail_search': 'microsoft.mail.search',
  'uouowork.partner.archive': 'business.partners.archive',
  'uouowork.partner.candidate_read': 'partner.candidate.read',
  'uouowork.partner.candidates_search': 'partner.candidates.search',
  'uouowork.partner.contact_update': 'partner.contact.update',
  'uouowork.partner.create': 'partner.create',
  'uouowork.partner.customer_external_search': 'customer.external.search',
  'uouowork.partner.detail': 'business.partners.detail',
  'uouowork.partner.product_relation_search': 'partner.product_relation.search',
  'uouowork.partner.read': 'partner.read',
  'uouowork.partner.search': 'business.partners.search',
  'uouowork.partner.supplier_external_search': 'supplier.external.search',
  'uouowork.partner.update': 'partner.update',
  'uouowork.procurement.draft_prepare': 'procurement.draft.prepare',
  'uouowork.procurement.draft_read': 'procurement.draft.read',
  'uouowork.procurement.order_read': 'procurement.order.read',
  'uouowork.procurement.order_search': 'procurement.order.search',
  'uouowork.procurement.receipt_read': 'procurement.receipt.read',
  'uouowork.procurement.rfq_create': 'procurement.rfq.create',
  'uouowork.procurement.rfq_quote_ingest': 'procurement.rfq.quote.ingest',
  'uouowork.procurement.submit_approved': 'procurement.submit.approved',
  'uouowork.product.archive': 'business.products.archive',
  'uouowork.product.create': 'product.create',
  'uouowork.product.detail': 'business.products.detail',
  'uouowork.product.external_search': 'product.external.search',
  'uouowork.product.match': 'product.search',
  'uouowork.product.search': 'business.products.search',
  'uouowork.product.update': 'business.products.update',
  'uouowork.quote.odoo_sync': 'quote.odoo.sync',
  'uouowork.quote.order_confirm': 'quote.order.confirm',
  'uouowork.reporting.finance_receivable_read': 'reporting.finance.receivable.read',
  'uouowork.reporting.inventory_summary_read': 'reporting.inventory.summary.read',
  'uouowork.reporting.procurement_summary_read': 'reporting.procurement.summary.read',
  'uouowork.reporting.sales_summary_read': 'reporting.sales.summary.read',
  'uouowork.sales.customer_order_count_aggregate': 'sales.customer_order_count.aggregate',
  'uouowork.sales.order_read': 'sales.order.read',
  'uouowork.sales.order_receipt_read': 'sales.order.receipt.read',
  'uouowork.sales.order_search': 'sales.order.search',
  'uouowork.sales.order_stats_aggregate': 'sales.order.stats.aggregate',
  'uouowork.sales.order_submit_approved': 'sales.order.submit.approved',
  'uouowork.sales.quote_draft_prepare': 'sales.quote.draft.prepare',
  'uouowork.sales.quote_draft_read': 'sales.quote.draft.read',
  'uouowork.schedule.archive': 'business.schedules.archive',
  'uouowork.schedule.cancel': 'business.schedules.cancel',
  'uouowork.schedule.create': 'platform.schedule.create',
  'uouowork.schedule.detail': 'business.schedules.detail',
  'uouowork.schedule.search': 'business.schedules.search',
  'uouowork.schedule.update': 'platform.schedule.update',
  'uouowork.supply_chain.records_detail': 'business.supply_chain.records.detail',
  'uouowork.supply_chain.records_list': 'business.supply_chain.records.list',
  'uouowork.task.artifact_create': 'task.artifact.create',
  'uouowork.task.document_read': 'task.document.read',
  'uouowork.workflow.archive': 'business.workflows.archive',
  'uouowork.workflow.attach': 'workflow.attach',
  'uouowork.workflow.detail': 'business.workflows.detail',
  'uouowork.workflow.draft_create': 'workflow.draft.create',
  'uouowork.workflow.search': 'business.workflows.search',
  'uouowork.workflow.start': 'workflow.start',
  'uouowork.workflow.update': 'business.workflows.update',
})

/** Resolve a canonical `uouowork.*` ID (or legacy alias) to the registered internal ID. */
export function normalizeCapabilityId(capabilityId: string): string {
  return LEGACY_CAPABILITY_ID_BY_CANONICAL[capabilityId] ?? capabilityId
}

function withCanonicalCapabilityIds(legacyCapabilityIds: readonly string[]): ReadonlySet<string> {
  const canonicalByLegacy = new Map<string, string[]>()
  for (const [canonical, legacy] of Object.entries(LEGACY_CAPABILITY_ID_BY_CANONICAL)) {
    const aliases = canonicalByLegacy.get(legacy) ?? []
    aliases.push(canonical)
    canonicalByLegacy.set(legacy, aliases)
  }
  return new Set([...legacyCapabilityIds, ...legacyCapabilityIds.flatMap(id => canonicalByLegacy.get(id) ?? [])])
}

/** Directly executable Uouo Work write capabilities exposed to Harness Sessions.
 * Matrix-delegated message/group/meeting writes and whitelisted approval/Odoo
 * capabilities are direct; `group.request.create` stays on the Task flow because
 * its group reply bridge requires a persisted built-in Agent Task/Run.
 */
/** ERP/Odoo write capabilities confirmed, approved, deduplicated and audited
 * inside the Harness Session rather than through a built-in Agent Task. */
export const DIRECT_HARNESS_CONFIRMATION_CAPABILITY_IDS: ReadonlySet<string> = withCanonicalCapabilityIds([
  'crm.activity.create',
  'inventory.adjustment.draft.prepare', 'inventory.adjustment.submit.approved',
  'inventory.delivery.draft.prepare', 'inventory.delivery.submit.approved',
  'inventory.inbound.draft.prepare', 'inventory.inbound.submit.approved',
  'inventory.transfer.draft.create', 'inventory.transfer.submit.approved',
  'sales.quote.draft.prepare', 'sales.order.submit.approved',
  'finance.invoice.draft.prepare', 'finance.invoice.submit.approved',
  'finance.payment.draft.prepare', 'finance.payment.submit.approved',
  'manufacturing.production.draft.prepare', 'manufacturing.production.submit.approved',
  'procurement.draft.prepare', 'procurement.submit.approved',
])

export const DIRECT_WRITE_CAPABILITY_IDS: ReadonlySet<string> = withCanonicalCapabilityIds([
  'platform.schedule.create', 'platform.schedule.update', 'business.schedules.archive', 'business.schedules.cancel',
  'product.create', 'business.products.update', 'business.products.archive',
  'partner.create', 'partner.update', 'business.partners.archive',
  'workflow.draft.create', 'business.workflows.update', 'business.workflows.archive',
  'business.departments.create', 'business.departments.update', 'business.departments.archive',
  'business.members.update', 'business.members.invite', 'business.members.remove',
  'business.automations.create', 'business.automations.update', 'business.automations.delete',
  'activity.create', 'calendar.meeting.create', 'inventory.delivery.create',
  'group.public.join', 'video.meeting.create', 'group.create', 'group.members.invite',
  'group.update', 'group.members.remove', 'group.leave', 'group.dissolve',
  'room.message.send', 'room.message.broadcast', 'room.message.edit', 'room.message.redact',
  'procurement.rfq.create', 'procurement.rfq.quote.ingest', 'workflow.attach', 'workflow.start',
  'quote.odoo.sync', 'quote.order.confirm',
  ...DIRECT_HARNESS_CONFIRMATION_CAPABILITY_IDS,
])

/** Whitelisted capabilities whose workflow approval or human approval is executed
 * inside the Uouo Work Skill / Harness Session, so Harness may invoke them directly
 * without mimicking the built-in Agent Task confirmation step.
 */
export const DIRECT_HUMAN_APPROVAL_CAPABILITY_IDS: ReadonlySet<string> = withCanonicalCapabilityIds([
  'workflow.attach', 'workflow.start', 'quote.odoo.sync', 'quote.order.confirm',
  'inventory.adjustment.submit.approved', 'inventory.delivery.submit.approved',
  'inventory.inbound.submit.approved', 'inventory.transfer.submit.approved',
  'sales.order.submit.approved', 'finance.invoice.submit.approved',
  'finance.payment.submit.approved', 'manufacturing.production.submit.approved',
  'procurement.submit.approved',
])

/** Capabilities whose results can be returned directly from a Harness Session. */
export const DIRECT_EXECUTABLE_CAPABILITY_IDS: ReadonlySet<string> = withCanonicalCapabilityIds([
  'product.search', 'product.external.search', 'customer.external.search', 'supplier.external.search',
  'business.products.search', 'business.products.detail',
  'business.partners.search', 'business.partners.detail',
  'business.schedules.search', 'business.schedules.detail',
  'business.workflows.search', 'business.workflows.detail',
  'calendar.conflicts.read',
  'business.supply_chain.records.list', 'business.supply_chain.records.detail',
  'business.organization.summary',
  'business.members.search', 'business.members.detail',
  'business.departments.search', 'business.departments.detail',
  'business.automations.search', 'business.automations.detail',
  'partner.product_relation.search',
  'help.docs.search',
  'knowledge.bases.list', 'knowledge.documents.list', 'knowledge.document.read', 'knowledge.search',
  'app.draft.inspect',
  'google.drive.search', 'google.docs.read', 'google.mail.search', 'google.mail.read',
  'microsoft.drive.search', 'microsoft.drive.read', 'microsoft.mail.search', 'microsoft.mail.read',
  'group.public.search', 'group.list', 'group.read', 'group.members.status.read', 'room.unread.list', 'room.group.filter', 'room.messages.search',
  'partner.read',
  'master.customer.search', 'master.location.search', 'master.partner.read', 'master.product.read',
  'master.product.search', 'master.supplier.search', 'master.uom.list', 'master.warehouse.search',
  'inventory.adjustment.draft.read', 'inventory.adjustment.receipt.read',
  'inventory.delivery.draft.read', 'inventory.delivery.receipt.read',
  'inventory.inbound.draft.read', 'inventory.inbound.receipt.read',
  'inventory.move.search', 'inventory.stock.read', 'inventory.stock.search',
  'inventory.transfer.draft.read', 'inventory.transfer.receipt.read',
  'sales.order.read', 'sales.order.receipt.read', 'sales.order.search',
  'sales.customer_order_count.aggregate', 'sales.order.stats.aggregate', 'sales.quote.draft.read',
  'finance.invoice.draft.read', 'finance.invoice.receipt.read',
  'finance.payment.draft.read', 'finance.payment.receipt.read',
  'reporting.finance.receivable.read', 'reporting.inventory.summary.read',
  'reporting.procurement.summary.read', 'reporting.sales.summary.read',
  'crm.activity.list',
  'manufacturing.bom.read', 'manufacturing.bom.search',
  'manufacturing.production.draft.read', 'manufacturing.production.receipt.read',
  'procurement.draft.read', 'procurement.order.read', 'procurement.order.search', 'procurement.receipt.read',
  ...DIRECT_WRITE_CAPABILITY_IDS,
])

/** Parse one first-party capability result into its typed or generic union member.
 * @param capabilityId - registered capability whose output is being parsed.
 * @param payload - untrusted capability output from Uouo Work.
 * @returns validated capability output.
 * @throws UouoAccountError when the output type is unsupported or invalid.
 */
export function parseCapabilityResult(capabilityId: string, payload: unknown): UouoCapabilityResult {
  const internalCapabilityId = normalizeCapabilityId(capabilityId)
  switch (internalCapabilityId) {
    case 'product.search': {
      const parsed = productSearchDataSchema.safeParse(payload)
      if (!parsed.success) break
      return { capabilityId: capabilityId as 'product.search' | 'uouowork.product.match', kind: 'product-search', ...parsed.data }
    }
    case 'product.external.search': {
      const parsed = externalProductSearchDataSchema.safeParse(payload)
      if (!parsed.success) break
      return { capabilityId: capabilityId as 'product.external.search' | 'uouowork.product.external_search', kind: 'external-product-search', ...parsed.data }
    }
    case 'customer.external.search':
    case 'supplier.external.search': {
      const parsed = externalContactSearchDataSchema.safeParse(payload)
      if (!parsed.success) break
      return { capabilityId: capabilityId as 'customer.external.search' | 'supplier.external.search' | 'uouowork.partner.customer_external_search' | 'uouowork.partner.supplier_external_search', kind: 'external-contact-search', ...parsed.data }
    }
    case 'business.schedules.search': {
      const parsed = scheduleSearchDataSchema.safeParse(payload)
      if (!parsed.success) break
      return {
        capabilityId: capabilityId as 'business.schedules.search' | 'uouowork.schedule.search', kind: 'schedule-search',
        total: parsed.data.total, limit: parsed.data.limit, offset: parsed.data.offset,
        queryContext: {
          asOf: parsed.data.queryContext.asOf, timezone: parsed.data.queryContext.timezone,
          ...(parsed.data.queryContext.startDate === undefined ? {} : { startDate: parsed.data.queryContext.startDate }),
          ...(parsed.data.queryContext.endDate === undefined ? {} : { endDate: parsed.data.queryContext.endDate }),
        },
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
      return { capabilityId: capabilityId as 'calendar.conflicts.read' | 'uouowork.calendar.conflicts_read', kind: 'calendar-conflicts', conflicts: parsed.data.conflicts }
    }
    case 'business.partners.search': {
      const parsed = partnerSearchDataSchema.safeParse(payload)
      if (!parsed.success) break
      return { capabilityId: capabilityId as 'business.partners.search' | 'uouowork.partner.search', kind: 'partner-search', ...parsed.data }
    }
    case 'business.workflows.search': {
      const parsed = workflowSearchDataSchema.safeParse(payload)
      if (!parsed.success) break
      return { capabilityId: capabilityId as 'business.workflows.search' | 'uouowork.workflow.search', kind: 'workflow-search', ...parsed.data }
    }
    case 'business.products.search': {
      const parsed = internalProductSearchDataSchema.safeParse(payload)
      if (!parsed.success) break
      return { capabilityId: capabilityId as 'business.products.search' | 'uouowork.product.search', kind: 'internal-product-search', ...parsed.data }
    }
    default: {
      if (!DIRECT_EXECUTABLE_CAPABILITY_IDS.has(capabilityId)) {
        throw new UouoAccountError('This capability does not have a supported direct result type.', 'UOUO_CAPABILITY_NOT_IMPLEMENTED')
      }
      const parsed = jsonValueSchema.safeParse(payload)
      if (!parsed.success) throw new UouoAccountError('Uouo Work returned an invalid capability result.', 'UOUO_RESPONSE_INVALID')
      return { capabilityId: capabilityId as UouoDirectWriteCapabilityId, kind: 'capability-result', data: parsed.data }
    }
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

/** Navigation targets rendered on an OAuth callback failure page.
 * All values must be absolute http(s) URLs owned by the Host; they are attribute-escaped before rendering.
 */
export interface CallbackErrorPageOptions {
  /** Host page the user can return to and retry sign-in from. */
  readonly returnUrl?: string
  /** Fresh browser sign-in entry point offered as a secondary action. */
  readonly retryUrl?: string
}

interface CallbackErrorCopy {
  readonly heading: string
  readonly description: string
}

/** Translate a Host-side callback failure into user-facing Chinese copy without losing the English detail. */
function callbackErrorCopy(message: string): CallbackErrorCopy {
  const normalized = message.toLowerCase()
  if (normalized.includes('no uouo work login is waiting')) {
    return { heading: '登录请求已失效', description: '这次登录请求已经结束或超时。请返回 Agent 页面重新登录。' }
  }
  if (normalized.includes('callback is invalid') || normalized.includes('could not be verified')) {
    return { heading: '登录回调无效', description: '登录回调信息校验失败，可能链接已过期。请返回 Agent 页面重新登录。' }
  }
  if (normalized.includes('did not complete this login')) {
    return { heading: '登录未完成', description: 'Uouo Work 没有完成这次授权。请返回 Agent 页面重新登录。' }
  }
  if (normalized.includes('could not be completed')) {
    return { heading: '登录未完成', description: '授权信息未能同步到当前应用，可能是网络波动或请求过于频繁。请稍等片刻后返回重试。' }
  }
  if (normalized.includes('could not be started')) {
    return { heading: '无法开始登录', description: '暂时无法启动 Uouo Work 登录。请返回 Agent 页面稍后重试。' }
  }
  if (normalized.includes('browser navigation') || normalized.includes('login request is invalid')) {
    return { heading: '请在应用内完成登录', description: '请返回 Agent 页面，通过页面上的登录入口重新登录。' }
  }
  return { heading: '登录未完成', description: '登录未能完成。请返回 Agent 页面后重试。' }
}

/** Complete a local OAuth callback failure with a readable page and explicit return actions.
 * @param response - local HTTP callback response.
 * @param status - HTTP status to send.
 * @param message - Host-side English failure detail, shown in a muted support line.
 * @param options - Host-owned navigation targets for returning to the app or restarting sign-in.
 * @returns nothing; ends the callback response with a no-store HTML page.
 */
export function writeCallback(
  response: ServerResponse, status: number, message: string, options: CallbackErrorPageOptions = {},
): void {
  const nonce = randomBytes(18).toString('base64')
  const copy = callbackErrorCopy(message)
  const returnAction = options.returnUrl === undefined
    ? '' : `<a class="primary" href="${escapeHtmlAttribute(options.returnUrl)}">返回并重试</a>`
  const retryAction = options.retryUrl === undefined
    ? '' : `<a class="secondary" href="${escapeHtmlAttribute(options.retryUrl)}">重新登录</a>`
  response.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': `default-src 'none'; style-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'`,
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
  })
  response.end(`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${copy.heading}</title>
<style nonce="${nonce}">
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px; color: #172033; background: #f4f6fa; font: 16px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
main { width: min(100%, 520px); padding: 40px; border: 1px solid #dce3ef; border-radius: 24px; background: #fff; box-shadow: 0 24px 64px rgb(24 39 75 / 12%); }
.mark { width: 48px; height: 48px; display: grid; place-items: center; border-radius: 14px; color: #fff; background: #dc2626; font-size: 24px; font-weight: 700; }
h1 { margin: 24px 0 12px; font-size: 26px; line-height: 1.25; }
p { margin: 0; color: #65738b; }
.actions { display: grid; gap: 12px; margin-top: 28px; }
.primary { display: block; padding: 15px 20px; border-radius: 12px; color: #fff; background: #2563eb; font-weight: 650; text-align: center; text-decoration: none; }
.primary:hover, .primary:focus-visible { background: #1d4ed8; }
.secondary { display: block; padding: 13px 20px; border: 1px solid #cfd8e6; border-radius: 12px; color: #172033; background: #fff; font-weight: 600; text-align: center; text-decoration: none; }
.secondary:hover, .secondary:focus-visible { border-color: #2563eb; color: #1d4ed8; }
.hint { margin-top: 18px; font-size: 14px; }
.english { margin-top: 24px; padding-top: 20px; border-top: 1px solid #e7ebf2; font-size: 13px; color: #8a97ab; overflow-wrap: anywhere; }
@media (max-width: 520px) { main { padding: 28px 24px; } h1 { font-size: 23px; } }
</style>
</head>
<body>
<main role="dialog" aria-modal="true" aria-labelledby="error-title" aria-describedby="error-copy">
<div class="mark" aria-hidden="true">!</div>
<h1 id="error-title">${copy.heading}</h1>
<p id="error-copy">${copy.description}</p>
<div class="actions">${returnAction}${retryAction}</div>
<p class="hint">如果点击后没有离开本页，请切回 Agent 窗口重新登录。</p>
<p class="english">${escapeHtmlText(message)}</p>
</main>
</body>
</html>`)
}

/** Show Desktop users a deliberate return action after the Host completes OAuth.
 * @param response - local HTTP callback response.
 * @returns nothing; writes a no-store page with a Desktop deep link.
 */
export function writeDesktopAuthorizationCallback(response: ServerResponse): void {
  const nonce = randomBytes(18).toString('base64')
  response.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'`,
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
  })
  response.end(`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Uouo Work 登录成功</title>
<style nonce="${nonce}">
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px; color: #172033; background: #f4f6fa; font: 16px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
main { width: min(100%, 520px); padding: 40px; border: 1px solid #dce3ef; border-radius: 24px; background: #fff; box-shadow: 0 24px 64px rgb(24 39 75 / 12%); }
.mark { width: 48px; height: 48px; display: grid; place-items: center; border-radius: 14px; color: #fff; background: #2563eb; font-size: 24px; font-weight: 700; }
h1 { margin: 24px 0 12px; font-size: 26px; line-height: 1.25; }
p { margin: 0; color: #65738b; }
.primary { display: block; margin-top: 28px; padding: 15px 20px; border-radius: 12px; color: #fff; background: #2563eb; font-weight: 650; text-align: center; text-decoration: none; }
.primary:hover, .primary:focus-visible { background: #1d4ed8; }
.fallback { margin-top: 18px; font-size: 14px; }
.english { margin-top: 24px; padding-top: 20px; border-top: 1px solid #e7ebf2; font-size: 14px; }
@media (max-width: 520px) { main { padding: 28px 24px; } h1 { font-size: 23px; } }
</style>
</head>
<body>
<main role="dialog" aria-modal="true" aria-labelledby="handoff-title" aria-describedby="handoff-copy">
<div class="mark" aria-hidden="true">✓</div>
<h1 id="handoff-title">登录成功，要打开 Desktop 客户端吗？</h1>
<p id="handoff-copy">Uouo Work 已完成登录。打开客户端后，将进入你刚才选择的 Agent 运行位置。</p>
<a class="primary" href="dsh://open">打开客户端</a>
<p class="fallback">如果客户端没有自动显示，请点击上方按钮重新打开。</p>
<p class="english">Uouo Work sign-in is complete. Open Desktop to continue to your selected Agent Host.</p>
</main>
<script nonce="${nonce}">history.replaceState(null, '', location.pathname);</script>
</body>
</html>`)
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

function escapeHtmlText(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}
