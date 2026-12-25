/** Resolve the Agent execution target from the shared Host selection and this Desktop's local choice. */

import type { UouoHostConnection, UouoHostDirectory } from '@deepseek-ai/dsh-uouowork-account/types'

/** Agent execution target selected for one Desktop process. */
export type DesktopAgentTarget = { readonly kind: 'local' } | { readonly kind: 'linked'; readonly host: UouoHostConnection }

/** Explicit local Desktop selection stays local until this Desktop selects a registered Host. */
export interface DesktopLocalAgentOverride {
  readonly enabled: boolean
}

/**
 * Resolve the explicit local Desktop override or the account-selected linked Host.
 * @param directory - current tenant's validated Host directory.
 * @param localOverride - whether this Desktop explicitly selected its local Agent.
 * @returns the local Desktop or the registered Host selected by the account.
 */
export function resolveDesktopAgentTarget(
  directory: UouoHostDirectory,
  localOverride: DesktopLocalAgentOverride,
): DesktopAgentTarget {
  if (localOverride.enabled) return { kind: 'local' }
  if (directory.activeHostId === null) return { kind: 'local' }
  const host = directory.hosts.find(candidate => candidate.id === directory.activeHostId)
  if (host === undefined) throw new Error('desktop Agent: selected Host is not in the tenant directory')
  return { kind: 'linked', host }
}

/**
 * Select the tenant's cloud Agent Host.
 * @param directory - current tenant's validated Host directory.
 * @returns the active cloud Host when it is cloud-kind, otherwise the first cloud Host; undefined when none exists.
 */
export function resolveCloudAgentHost(directory: UouoHostDirectory): UouoHostConnection | undefined {
  const active = directory.activeHostId === null
    ? undefined : directory.hosts.find(host => host.id === directory.activeHostId)
  if (active?.kind === 'cloud') return active
  return directory.hosts.find(host => host.kind === 'cloud')
}
