/** Uouo Work identity and tenant values shared with Host consumers. */

import type { Branded } from '@deepseek-ai/dsh-brand'

/** JSON data supported by capability input schemas and the Typert wire codec. */
export type UouoJsonValue = string | number | boolean | null | UouoJsonValue[] | UouoJsonObject

/** JSON object with recursively validated values. */
export interface UouoJsonObject { [key: string]: UouoJsonValue }

/** Opaque account identifier returned by Uouo Work. */
export type UouoUserId = Branded<'UouoUserId'>
/** Opaque tenant identifier returned by Uouo Work. */
export type UouoTenantId = Branded<'UouoTenantId'>
/** Local identifier for one browser authorization attempt. */
export type UouoLoginAttemptId = Branded<'UouoLoginAttemptId'>

/** Uouo Work page opened by a menu action in the Harness account card. */
export type UouoWorkPage = 'messages' | 'settings' | 'profile' | 'admin'

/** Account display preferences supported by both Uouo Work and the Harness menu. */
export interface UouoAccountPreferences {
  readonly displayLanguage?: 'en-US' | 'zh-CN' | undefined
  readonly themeMode?: 'system' | 'light' | 'dark' | undefined
}

/** Profile fields safe to expose to the application UI. */
export interface UouoUser {
  readonly id: UouoUserId
  readonly email: string
  readonly name: string
  readonly matrixUsername?: string
}

/** Tenant the signed-in user can select. */
export interface UouoTenant {
  readonly tenantId: UouoTenantId
  readonly name: string
  /** Platform slug used to identify the tenant in Uouo Work. */
  readonly tenantSlug?: string
  /** Current user's membership role reported by the tenant directory. */
  readonly role?: string
  readonly status: 'active'
}

/** Client-safe state of the active authorization attempt. */
export interface UouoLoginAttempt {
  readonly id: UouoLoginAttemptId
  readonly phase: 'waiting' | 'exchanging' | 'failed'
  readonly message?: string
}

/** Snapshot returned by the account Remote service. */
export interface UouoAccountSnapshot {
  readonly status: 'signed-out' | 'signed-in'
  readonly user: UouoUser | null
  readonly tenants: readonly UouoTenant[]
  readonly activeTenantId: UouoTenantId | null
  readonly attempt: UouoLoginAttempt | null
}

/** Result of opening the Uouo authorize page in a browser owned by the application. */
export interface UouoLoginRequest {
  readonly attemptId: UouoLoginAttemptId
  readonly authorizeUrl: string
  readonly redirectUri: string
}

/** State update emitted by the client-safe account stream. */
export interface UouoAccountUpdate {
  readonly type: 'snapshot'
  readonly state: UouoAccountSnapshot
}

/** Outcome of local sign-out and best-effort remote Platform-session revocation. */
export interface UouoLogoutResult {
  readonly state: UouoAccountSnapshot
  readonly revocation: 'confirmed' | 'unconfirmed' | 'no-session'
}

/** Public catalog data returned by the tenant AI Service Center. */
export interface UouoModel {
  readonly id: string
  readonly modelId: string
  readonly displayName: string
  readonly providerType: string
  readonly supportsVision: boolean
  readonly contextTokens?: number
  readonly maxOutputTokens?: number
  readonly temperature?: number
  /** Decimal strings retain the tenant's configured pricing precision. */
  readonly inputPricePerMillion?: string
  /** Decimal strings retain the tenant's configured pricing precision. */
  readonly outputPricePerMillion?: string
  readonly priceCurrency?: string
}

/** Tenant catalog with an optional server-selected default. */
export interface UouoModelCatalog {
  readonly models: readonly UouoModel[]
  readonly defaultModelId: string | null
}

/** Capability metadata exposed by the selected tenant's Harness catalog. */
export interface UouoCapability {
  readonly id: string
  readonly version: string
  readonly purpose: string
  readonly sideEffect: 'read_only' | 'draft' | 'write' | 'external_write'
  readonly confirmationPolicy: 'none' | 'user_confirmation' | 'always_user_confirmation' | 'human_approval'
  readonly requiredPermissions: readonly string[]
  readonly providerTypes: readonly ('internal' | 'connector')[]
  readonly executable: boolean
  readonly tenantScope: 'tenant_member' | 'tenant_admin'
  readonly objectScope: string
  readonly requiresConfirmation: boolean
  readonly inputSchema: Readonly<Record<string, UouoJsonValue>>
}

/** Skill-like item attached to one or more tenant capabilities. */
export interface UouoSkill {
  readonly id: string
  readonly kind: 'skill' | 'expert' | 'plugin'
  readonly version: string
  readonly name: string
  readonly description: string
  readonly instructions: string
  readonly instructionsAvailable: boolean
  readonly capabilityIds: readonly string[]
  /** Server-owned business domains used to curate this Skill for Harness Agent roles. */
  readonly businessDomains?: readonly string[]
  readonly pluginMetadata?: UouoPluginMetadata
}

/** Dependency information for a tenant plugin presented in the skill catalog. */
export interface UouoPluginDependency {
  readonly pluginId: string
  readonly version: string
}

/** Validated plugin metadata included only for plugin entries. */
export interface UouoPluginMetadata {
  readonly dependencies: readonly UouoPluginDependency[]
  readonly requiredPermissions: readonly string[]
  readonly riskLevel: 'low' | 'medium' | 'high'
}

/** Capability and skill catalog for one tenant. */
export interface UouoCapabilityCatalog {
  readonly tenantId: UouoTenantId
  readonly capabilities: readonly UouoCapability[]
  readonly skills: readonly UouoSkill[]
}

/** Supported business domains for a Harness handoff to an existing Uouo Work Task. */
export type UouoTaskDomain = 'schedule' | 'meeting' | 'message' | 'group' | 'workflow' | 'product' | 'partner' | 'supply_chain'

/** Approval metadata exposed without the private contents of a Uouo Work plan. */
export interface UouoTaskPlanStatus {
  readonly version: number
  readonly status: 'proposed' | 'approved' | 'rejected' | 'superseded'
  readonly stepCount: number
}

/** Safe final outcome and ERP receipt entries returned by the owned Task status read. */
export interface UouoTaskActivity {
  readonly outcomes: readonly {
    readonly type: 'result_summary' | 'error'
    readonly summary: string
    readonly createdAt: string
  }[]
  readonly receipts: readonly {
    readonly system: string
    readonly documentNumber: string
    readonly status: string
    readonly occurredAt: string
  }[]
}

/** Safe Task metadata returned to a Harness Session after a handoff. */
export interface UouoAgentTaskSummary {
  readonly taskId: string
  readonly title: string
  readonly status: 'draft' | 'running' | 'waiting_user' | 'waiting_approval' | 'waiting_event' | 'completed' | 'failed' | 'cancelled' | 'archived'
  readonly createdAt: string
  readonly updatedAt: string
  readonly domain?: UouoTaskDomain
  readonly plan?: UouoTaskPlanStatus | null
  readonly runStatus?: 'planning' | 'running' | 'waiting_user' | 'waiting_approval' | 'waiting_event' | 'completed' | 'failed' | 'cancelled' | 'timed_out' | null
  readonly approval?: { readonly status: 'pending'; readonly scope: 'plan' | 'action' } | null
  readonly activity?: UouoTaskActivity
}

/** Safe scenario-specific supply-chain facts and workflow status returned by Uouo Work. */
export interface UouoSupplyChainFacts {
  readonly scenario: 'inventory_replenishment' | 'inventory_transfer' | 'procurement'
  readonly source: 'live_replenishment_facts' | 'live_transfer_facts' | 'recorded_procurement_plan'
  readonly synthetic: boolean
  readonly evaluatedAt?: string
  readonly supplyChain?: UouoJsonObject | null
  readonly calculation?: UouoJsonObject
  readonly sandboxScenario?: UouoJsonObject | null
  readonly syntheticReservation?: UouoJsonObject | null
  readonly decisionFreshness?: { readonly decisionEventId: string; readonly matchesCurrentFacts: boolean } | null
  readonly facts?: UouoJsonObject
  readonly plan?: UouoJsonObject
  readonly sourceDecision?: UouoJsonObject | null
  readonly approval?: UouoJsonObject | null
  readonly handoff?: UouoJsonObject | null
  readonly receipt?: UouoSupplyChainReceiptSummary | null
  readonly currentInventoryIncluded?: boolean
}

/** Current execution result or manual receipt review state for the linked decision. */
export interface UouoSupplyChainReceiptSummary {
  readonly status: string
  readonly phase: 'manual' | 'submit' | 'unknown'
  readonly externalReference: string | null
  readonly occurredAt: string
  readonly reviewStatus: 'pending_review' | 'needs_evidence' | 'verified' | 'rejected' | null
}

/** Safe supply-chain record linked to one owned Uouo Work Task. */
export interface UouoSupplyChainRecordSummary {
  readonly id: string
  readonly scenario: 'inventory_replenishment' | 'inventory_transfer' | 'procurement'
  readonly title: string
  readonly sku: string
  readonly productId: string
  readonly variantId: string
  readonly siteCode: string
  readonly locationId: string
  readonly synthetic: boolean
  readonly source: { readonly kind: 'user_input' } | { readonly kind: 'task_message'; readonly request_ref: string }
  readonly createdAt: string
  readonly updatedAt: string
}

/** Deterministic supply-chain decision proposal recorded by Uouo Work for review. */
export interface UouoSupplyChainDecisionSummary {
  readonly decisionEventId: string
  readonly type: 'decision.proposed' | 'decision.revised'
  readonly decisionVersion: number
  readonly status: string
  readonly synthetic: boolean
  readonly capturedAt: string
  readonly blockers: readonly string[]
  readonly calculation: UouoJsonObject
  readonly reviewRequired: true
}

/** Deterministic two-location transfer proposal recorded by Uouo Work for review. */
export interface UouoSupplyChainTransferProposal {
  readonly record: {
    readonly id: string
    readonly scenario: 'inventory_transfer'
    readonly sku: string
    readonly productId: string
    readonly variantId: string
    readonly siteCode: string
    readonly synthetic: boolean
  }
  readonly facts: UouoJsonObject
  readonly calculation: UouoJsonObject
  readonly decision: {
    readonly decisionEventId: string
    readonly type: 'decision.proposed' | 'decision.revised'
    readonly decisionVersion: number
    readonly status: string
    readonly synthetic: boolean
    readonly blockers: readonly string[]
    readonly reviewRequired: true
  }
}

/** Bounded status projection for an approved Uouo Work transfer submission or reconciliation. */
export interface UouoSupplyChainTransferExecution {
  readonly action: 'submit' | 'reconcile'
  readonly status: string
  readonly decisionEventId: string
  readonly phase: 'submit' | 'reconcile'
  readonly idempotencyKey: string
  readonly externalReference: string | null
  readonly occurredAt: string
  readonly reviewRequired: false
}

/** Bounded status projection for an approved Uouo Work procurement submission or reconciliation. */
export interface UouoSupplyChainProcurementExecution {
  readonly action: 'submit' | 'reconcile'
  readonly status: string
  readonly decisionEventId: string
  readonly phase: 'submit'
  readonly idempotencyKey: string
  readonly externalReference: string | null
  readonly occurredAt: string
  readonly reviewRequired: false
}

/** Safe summary of a user-reported manual action awaiting Uouo Work evidence review. */
export interface UouoSupplyChainExecutionReceipt {
  readonly receiptId: string
  readonly decisionEventId: string
  readonly actionType: 'purchase_order_reported' | 'inventory_transfer_reported' | 'other'
  readonly externalReference: string
  readonly reviewStatus: 'pending_review' | 'needs_evidence' | 'verified' | 'rejected'
  readonly occurredAt: string
  readonly reviewRequired: boolean
}

/** Bounded procurement proposal derived from a current replenishment decision and saved supplier selection. */
export interface UouoSupplyChainProcurementProposal {
  readonly record: {
    readonly id: string
    readonly scenario: 'procurement'
    readonly sku: string
    readonly productId: string
    readonly variantId: string
    readonly siteCode: string
    readonly synthetic: boolean
  }
  readonly decision: {
    readonly decisionEventId: string
    readonly type: 'decision.proposed' | 'decision.revised'
    readonly decisionVersion: number
    readonly status: string
    readonly synthetic: boolean
    readonly blockers: readonly string[]
    readonly reviewRequired: true
  }
  readonly source: {
    readonly recordId: string
    readonly decisionEventId: string
  }
  readonly quantity: {
    readonly value: number
    readonly unit: string
  }
  readonly quantityBasis: 'with_confirmed_inbound' | 'without_inbound'
  readonly supplier: {
    readonly id: string
    readonly name: string
  }
}

/** Product directory row returned by `product.search`. */
export interface UouoProductSearchRecord {
  readonly product_id: string
  readonly variant_id: string
  readonly code: string
  readonly name: string
  readonly kind: 'goods' | 'service'
  readonly specification: string | null
  readonly sku: string
  readonly unit_code: string
  readonly unit_name: string
}

/** Odoo product row returned by `product.external.search`. */
export interface UouoExternalProductRecord {
  readonly id: number
  readonly name: string
  readonly defaultCode: string
  readonly barcode: string
  readonly unitId: number | null
  readonly unitName: string
  readonly active: boolean
  readonly saleOk: boolean
  readonly purchaseOk: boolean
  readonly listPrice: number | null
  readonly updatedAt: string
}

/** Odoo contact row returned by customer and supplier search. */
export interface UouoExternalContactRecord {
  readonly id: number
  readonly name: string
  readonly displayName: string
  readonly email: string
  readonly phone: string
  readonly mobile: string
  readonly isCompany: boolean
}

/** Uouo.Work platform schedule row returned by `business.schedules.search`. */
export interface UouoScheduleSearchRecord {
  readonly scheduleId: string
  readonly title: string
  readonly scheduleType: 'followup' | 'visit' | 'meeting' | 'trip' | 'other' | 'custom'
  readonly startsAt: string
  readonly endsAt: string | null
  readonly timezone: string
  readonly partnerId: string | null
  readonly partnerName: string | null
  readonly status: 'scheduled' | 'completed' | 'cancelled'
  readonly participantCount: number
  readonly updatedAt: string
  readonly occurrenceDate?: string
  readonly localStartsAt?: string
  readonly localEndsAt?: string | null
}

/** Busy interval returned by `calendar.conflicts.read` for the mapped Odoo user. */
export interface UouoCalendarConflict {
  readonly startsAt: string
  readonly endsAt: string
  readonly allDay: boolean
}

/** Uouo.Work partner row returned by the actor-authorized internal directory search. */
export interface UouoPartnerSearchRecord {
  readonly id: string
  readonly name: string
  readonly code: string | null
  readonly roles: readonly ('customer' | 'supplier' | 'bank' | 'other')[]
  readonly status: 'prospect' | 'active' | 'inactive'
}

/** Visible workflow template summary returned by `business.workflows.search`. */
export interface UouoWorkflowSearchRecord {
  readonly templateId: number
  readonly name: string
  readonly description: string
  readonly objectModel: 'res.partner' | 'crm.lead' | 'platform.partner'
  readonly scope: 'system' | 'tenant'
  readonly status: 'draft' | 'active' | 'archived'
  readonly version: number
}

/** Product directory row returned by the internal business product search. */
export interface UouoInternalProductSearchRecord {
  readonly id: string
  readonly code: string
  readonly name: string
  readonly kind: 'goods' | 'service'
  readonly specification: string | null
  readonly sku: string
  readonly unit: string
}

/** Typed result of the first read-only tenant capabilities. */
export type UouoCapabilityResult =
  | {
    readonly capabilityId: 'product.search'
    readonly kind: 'product-search'
    readonly total: number
    readonly records: readonly UouoProductSearchRecord[]
  }
  | {
    readonly capabilityId: 'product.external.search'
    readonly kind: 'external-product-search'
    readonly total: number
    readonly records: readonly UouoExternalProductRecord[]
  }
  | {
    readonly capabilityId: 'customer.external.search' | 'supplier.external.search'
    readonly kind: 'external-contact-search'
    readonly total: number
    readonly records: readonly UouoExternalContactRecord[]
  }
  | {
    readonly capabilityId: 'business.schedules.search'
    readonly kind: 'schedule-search'
    readonly total: number
    readonly limit: number
    readonly offset: number
    readonly queryContext: { readonly asOf: string; readonly timezone: string | null }
    readonly records: readonly UouoScheduleSearchRecord[]
  }
  | {
    readonly capabilityId: 'calendar.conflicts.read'
    readonly kind: 'calendar-conflicts'
    readonly conflicts: readonly UouoCalendarConflict[]
  }
  | {
    readonly capabilityId: 'business.partners.search'
    readonly kind: 'partner-search'
    readonly total: number
    readonly limit: number
    readonly offset: number
    readonly records: readonly UouoPartnerSearchRecord[]
  }
  | {
    readonly capabilityId: 'business.workflows.search'
    readonly kind: 'workflow-search'
    readonly total: number
    readonly limit: number
    readonly offset: number
    readonly records: readonly UouoWorkflowSearchRecord[]
  }
  | {
    readonly capabilityId: 'business.products.search'
    readonly kind: 'internal-product-search'
    readonly total: number
    readonly limit: number
    readonly offset: number
    readonly records: readonly UouoInternalProductSearchRecord[]
  }

/** One normalized text or tool result returned by the tenant inference endpoint. */
export interface UouoCompletion {
  readonly text: string
  readonly model: string
  readonly requestId?: string
  readonly usage?: {
    readonly inputTokens?: number
    readonly outputTokens?: number
    readonly totalTokens?: number
  }
  readonly toolCalls?: readonly {
    readonly id: string
    readonly name: string
    readonly arguments: string
  }[]
}

/** Provider-neutral complete request forwarded to the tenant inference endpoint. */
export interface UouoCompletionRequest {
  readonly user?: string
  readonly system?: string
  readonly messages: readonly {
    readonly role: 'system' | 'developer' | 'user' | 'assistant' | 'tool'
    readonly content: string | readonly Record<string, unknown>[]
    readonly tool_call_id?: string
    readonly tool_calls?: readonly {
      readonly id: string
      readonly type: 'function'
      readonly function: { readonly name: string; readonly arguments: string }
    }[]
  }[]
  readonly tools?: readonly {
    readonly type: 'function'
    readonly function: { readonly name: string; readonly description: string; readonly parameters: Record<string, unknown> }
  }[]
  readonly max_output_tokens?: number
  readonly temperature?: number
  readonly reasoning_effort?: string
}
