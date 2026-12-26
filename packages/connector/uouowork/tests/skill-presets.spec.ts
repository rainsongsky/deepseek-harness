import { brandString } from '@deepseek-ai/dsh-brand'
import type { UouoCapabilityCatalog, UouoTaskDomain, UouoTenantId } from '@deepseek-ai/dsh-uouowork-account/types'
import { describe, expect, it } from 'vitest'
import { catalogForAgentPreset } from '../src/skill-presets.ts'

const domains: readonly UouoTaskDomain[] = [
  'schedule', 'meeting', 'message', 'group', 'workflow', 'product', 'partner', 'supply_chain',
]
const baselineOrganizationDomains = ['member', 'department'] as const
const allPresetDomains = [...domains, ...baselineOrganizationDomains]

const catalog: UouoCapabilityCatalog = {
  tenantId: brandString<UouoTenantId>('tenant-a'),
  capabilities: [],
  skills: [
    ...allPresetDomains.map(domain => ({
      id: `tenant:${domain}`, kind: 'skill' as const, version: '1', name: domain, description: domain,
      instructions: `Instructions for ${domain}.`, instructionsAvailable: true, capabilityIds: [], businessDomains: [domain],
    })),
    { id: 'legacy-skill', kind: 'skill', version: '1', name: 'Legacy', description: 'Legacy',
      instructions: 'Legacy instructions.', instructionsAvailable: true, capabilityIds: [] },
    { id: 'future-skill', kind: 'skill', version: '1', name: 'Future', description: 'Future',
      instructions: 'Future instructions.', instructionsAvailable: true, capabilityIds: [], businessDomains: ['future-domain'] },
  ],
}

describe('Uouo Work business role catalog', () => {
  it.each([
    ['business-sales', ['product', 'partner', 'message', 'group', 'workflow', ...baselineOrganizationDomains]],
    ['business-production', ['product', 'workflow', 'supply_chain', ...baselineOrganizationDomains]],
    ['business-supply-chain', ['supply_chain', 'product', 'partner', 'workflow', ...baselineOrganizationDomains]],
    ['business-operations', allPresetDomains],
  ] as const)('selects server-tagged Skills for %s', (preset, expectedDomains) => {
    expect(catalogForAgentPreset(catalog, preset).skills.map(({ id }) => id).sort())
      .toEqual(expectedDomains.map(domain => `tenant:${domain}`).sort())
  })

  it('keeps organization directory capabilities linked to business presets', () => {
    const withCapabilities: UouoCapabilityCatalog = {
      ...catalog,
      capabilities: [{
        id: 'uouowork.member.search', version: '1',
        purpose: 'Query active members and employee count',
        requiredPermissions: ['org.members'], providerTypes: ['internal'],
        tenantScope: 'tenant_admin', objectScope: 'tenant_catalog',
        sideEffect: 'read_only', confirmationPolicy: 'none', requiresConfirmation: false,
        inputSchema: { type: 'object', properties: {} },
        executable: true,
      }],
      skills: catalog.skills.map(skill => skill.id === 'tenant:member'
        ? { ...skill, capabilityIds: ['uouowork.member.search'] }
        : skill),
    }
    const scoped = catalogForAgentPreset(withCapabilities, 'business-operations')
    expect(scoped.skills.map(({ id }) => id)).toContain('tenant:member')
    expect(scoped.capabilities.map(({ id }) => id)).toContain('uouowork.member.search')
  })

  it('keeps untagged and unknown-domain Skills out of business roles but leaves standard catalogs intact', () => {
    expect(catalogForAgentPreset(catalog, 'business-sales').skills.map(({ id }) => id)).not.toEqual(expect.arrayContaining(['legacy-skill', 'future-skill']))
    expect(catalogForAgentPreset(catalog, 'standard').skills).toEqual(catalog.skills)
    expect(catalogForAgentPreset(catalog, 'business-unknown')).toMatchObject({ skills: [], capabilities: [] })
  })
})
