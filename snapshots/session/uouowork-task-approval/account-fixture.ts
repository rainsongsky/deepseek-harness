import type { Context } from '@deepseek-ai/cordis'

/** Supply a schedule Skill and bounded pending approval summary to the real connector. */
export function apply(ctx: Context): void {
  ctx.provide('uouoAccount', {
    getTaskForSession: async () => ({
      taskId: '6bf8ed7d-5777-44a5-af27-cdc792e85651',
      title: 'Review supplier replenishment',
      status: 'waiting_approval',
      createdAt: '2026-12-17T00:00:00.000Z',
      updatedAt: '2026-12-17T00:05:00.000Z',
      plan: { version: 2, status: 'proposed', stepCount: 3 },
      runStatus: 'waiting_approval',
      approval: { status: 'pending', scope: 'plan' },
      activity: { outcomes: [], receipts: [] },
    }),
    getSupplyChainFactsForSession: async () => ({
      scenario: 'inventory_transfer',
      source: 'live_transfer_facts',
      synthetic: false,
      evaluatedAt: '2026-12-17T00:04:00.000Z',
      facts: { sourceLocationId: 'WH-A', destinationLocationId: 'WH-B' },
      calculation: { status: 'waiting_for_data', blockers: ['SOURCE_INVENTORY_MISSING'] },
      decisionFreshness: { decisionEventId: 'd7cae21f-1f1a-4d64-9abe-8a08d83f5799', matchesCurrentFacts: false },
      approval: null,
      handoff: null,
      receipt: null,
    }),
    getServiceOrigin: () => 'https://uouo.example',
    getTenantForSession: async () => 'fa8d86f5-171f-48c9-b2f6-71d7c389a91b',
    listCapabilitiesForSession: async () => ({
      tenantId: 'fa8d86f5-171f-48c9-b2f6-71d7c389a91b',
      capabilities: [
        { id: 'business.partners.search', version: '1', purpose: 'Search visible suppliers', requiredPermissions: [],
          providerTypes: ['internal'], executable: true, tenantScope: 'tenant_member', objectScope: 'visible partners',
          sideEffect: 'read_only', confirmationPolicy: 'none', requiresConfirmation: false, inputSchema: { role: { type: 'string' } } },
        { id: 'partner.update', version: '1', purpose: 'Update a partner', requiredPermissions: ['partner.manage'],
          providerTypes: ['internal'], executable: true, tenantScope: 'tenant_member', objectScope: 'owned partners',
          sideEffect: 'write', confirmationPolicy: 'user_confirmation', requiresConfirmation: true, inputSchema: {} },
      ],
      skills: [{ id: 'supplier-review', kind: 'skill', version: '1', name: '合作伙伴资料',
        description: 'Review suppliers with business.partners.search and update records with partner.update.',
        scope: '当前用户可见合作伙伴资料',
        instructions: 'Search suppliers with business.partners.search. Update supplier records with partner.update only after confirmation.',
        instructionsAvailable: true, capabilityIds: ['business.partners.search', 'partner.update'] }],
    }),
  } as never)
}
