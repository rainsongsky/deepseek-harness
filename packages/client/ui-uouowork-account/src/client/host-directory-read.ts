/** Settled results from loading shared Host state and this Desktop's local target. */
import type { UouoHostConnectionId, UouoHostDirectory } from '@deepseek-ai/dsh-uouowork-account/types'

/** Desktop target state returned by the app-only preload bridge. */
export interface DesktopLocalAgentTargetState {
  readonly enabled: boolean
  readonly activeHostId: UouoHostConnectionId | null
}

/** Host directory state with the local Desktop target preserved through directory errors. */
export interface HostDirectoryRead {
  readonly directory: UouoHostDirectory | null
  readonly localTarget: DesktopLocalAgentTargetState | null
  readonly failed: boolean
}

/** Whether this Desktop's explicit local Agent selection overrides the shared directory choice. */
export function isLocalDesktopTargetSelected(localTarget: DesktopLocalAgentTargetState | null): boolean {
  return localTarget?.enabled === true
}

/**
 * Keep the local Desktop choice when the account's shared Host directory is unavailable.
 * @param directory - settled shared Host directory request.
 * @param localTarget - settled Desktop main-process target request.
 * @returns both independent outcomes without treating a local read as a directory dependency.
 */
export function settleHostDirectoryRead(
  directory: PromiseSettledResult<UouoHostDirectory>,
  localTarget: PromiseSettledResult<DesktopLocalAgentTargetState | null>,
): HostDirectoryRead {
  return {
    directory: directory.status === 'fulfilled' ? directory.value : null,
    localTarget: localTarget.status === 'fulfilled' ? localTarget.value : null,
    failed: directory.status === 'rejected',
  }
}
