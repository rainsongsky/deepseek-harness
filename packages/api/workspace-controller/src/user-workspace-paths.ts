/** Resolve the durable directories assigned to one verified Uouo Work user. */

import { createHash } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import { defaultWorkspaceDirectory } from './default-directory.ts'

/** User's tenant-specific root and its fixed default Workspace directory. */
export interface UserWorkspacePaths {
  /** Directory below which this account and tenant may browse and register Workspaces. */
  readonly root: string
  /** Fixed first-use Workspace directory for this user. */
  readonly defaultPath: string
}

/**
 * Resolve the deterministic directory allocation for one verified user.
 * @param documentsDirectory - configured Documents directory, if present.
 * @param userId - verified Uouo Work user id.
 * @param tenantId - active tenant selected for this account.
 * @param origin - canonical Uouo Work origin that issued the account id.
 * @param signal - caller lifetime and Documents lookup deadline.
 * @returns the account-and-tenant root and default Workspace path.
 */
export async function userWorkspacePaths(
  documentsDirectory: string | undefined,
  userId: string,
  tenantId: string,
  origin: string,
  signal: AbortSignal,
): Promise<UserWorkspacePaths> {
  const defaultPath = await defaultWorkspaceDirectory(documentsDirectory, signal)
  const accountKey = createHash('sha256').update(JSON.stringify([origin, userId])).digest('hex').slice(0, 32)
  const tenantKey = createHash('sha256').update(tenantId).digest('hex').slice(0, 32)
  const root = join(dirname(defaultPath), 'accounts', accountKey, 'tenants', tenantKey)
  return { root, defaultPath: join(root, basename(defaultPath)) }
}
