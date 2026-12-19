import { describe, expect, it } from 'vitest'
import { capabilityCatalogSchema } from '../src/protocol.ts'

const capabilityCatalog = (skill: Record<string, unknown>) => ({
  success: true,
  data: { tenantId: 'tenant-1', capabilities: [], skills: [skill] },
})

const baseSkill = {
  id: 'business-products', kind: 'skill', version: '1', name: 'Products', description: 'Products',
  instructions: 'Read products.', instructionsAvailable: true, capabilityIds: [],
}

describe('Uouo Work capability catalog protocol', () => {
  it('accepts older catalog payloads without business-domain metadata', () => {
    const parsed = capabilityCatalogSchema.parse(capabilityCatalog(baseSkill))
    expect(parsed.data.skills[0]?.businessDomains).toBeUndefined()
  })

  it('accepts server-owned domain metadata and unknown future values', () => {
    const parsed = capabilityCatalogSchema.parse(capabilityCatalog({
      ...baseSkill, businessDomains: ['product', 'future-domain'],
    }))
    expect(parsed.data.skills[0]?.businessDomains).toEqual(['product', 'future-domain'])
  })
})
