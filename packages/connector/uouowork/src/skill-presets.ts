import type { UouoCapabilityCatalog } from '@deepseek-ai/dsh-uouowork-account/types'

const BUSINESS_DOMAINS_BY_PRESET: Readonly<Record<string, ReadonlySet<string>>> = {
  'business-sales': new Set(['product', 'partner', 'message', 'group', 'workflow']),
  'business-production': new Set(['product', 'workflow', 'supply_chain']),
  'business-supply-chain': new Set(['supply_chain', 'product', 'partner', 'workflow']),
  'business-operations': new Set([
    'schedule', 'meeting', 'message', 'group', 'workflow', 'product', 'partner', 'supply_chain',
  ]),
}

/** Filter published Skills and their read capabilities for one Harness Agent preset.
 * @param catalog - tenant catalog returned by Uouo Work.
 * @param agentPreset - durable preset id recorded on the Harness Session.
 * @returns the full catalog for nonbusiness presets, or Skills whose server-owned domain tags match the role.
 * Untagged Skills stay out of business presets.
 */
export function catalogForAgentPreset(
  catalog: UouoCapabilityCatalog,
  agentPreset: string | null | undefined,
): UouoCapabilityCatalog {
  if (agentPreset === null || agentPreset === undefined) return catalog
  const allowedDomains = BUSINESS_DOMAINS_BY_PRESET[agentPreset]
  if (allowedDomains === undefined) {
    return agentPreset.startsWith('business-') ? { ...catalog, skills: [], capabilities: [] } : catalog
  }

  const skills = catalog.skills.filter(skill => skill.businessDomains?.some(domain => allowedDomains.has(domain)) === true)
  const linkedCapabilityIds = new Set(skills.flatMap(skill => skill.capabilityIds))
  return {
    ...catalog,
    skills,
    capabilities: catalog.capabilities.filter(capability => linkedCapabilityIds.has(capability.id)),
  }
}
