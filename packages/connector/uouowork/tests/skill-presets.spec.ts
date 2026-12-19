import { brandString } from '@deepseek-ai/dsh-brand'
import type { UouoCapabilityCatalog, UouoTaskDomain, UouoTenantId } from '@deepseek-ai/dsh-uouowork-account/types'
import { describe, expect, it } from 'vitest'
import { catalogForAgentPreset } from '../src/skill-presets.ts'

const domains: readonly UouoTaskDomain[] = [
  'schedule', 'meeting', 'message', 'group', 'workflow', 'product', 'partner', 'supply_chain',
]

const catalog: UouoCapabilityCatalog = {
  tenantId: brandString<UouoTenantId>('tenant-a'),
  capabilities: [],
  skills: [
    ...domains.map(domain => ({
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
    ['business-sales', ['product', 'partner', 'message', 'group', 'workflow']],
    ['business-production', ['product', 'workflow', 'supply_chain']],
    ['business-supply-chain', ['supply_chain', 'product', 'partner', 'workflow']],
    ['business-operations', [...domains]],
  ] as const)('selects server-tagged Skills for %s', (preset, expectedDomains) => {
    expect(catalogForAgentPreset(catalog, preset).skills.map(({ id }) => id).sort())
      .toEqual(expectedDomains.map(domain => `tenant:${domain}`).sort())
  })

  it('keeps untagged and unknown-domain Skills out of business roles but leaves standard catalogs intact', () => {
    expect(catalogForAgentPreset(catalog, 'business-sales').skills.map(({ id }) => id)).not.toEqual(expect.arrayContaining(['legacy-skill', 'future-skill']))
    expect(catalogForAgentPreset(catalog, 'standard').skills).toEqual(catalog.skills)
    expect(catalogForAgentPreset(catalog, 'business-unknown')).toMatchObject({ skills: [], capabilities: [] })
  })
})
