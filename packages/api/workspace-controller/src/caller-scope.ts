/** Resolve the authenticated browser identity used to scope Workspace operations. */

import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { principalOf } from '@deepseek-ai/dsh-typert-protocol'
import type { Workspace } from '@deepseek-ai/dsh-workspace'
import type { WorkspaceOwner, WorkspaceOwnerId, WorkspaceOwnerTenantId } from '@deepseek-ai/dsh-workspace/types'

/** Account identity available to one Workspace Remote invocation. */
export type WorkspaceCallerScope =
  | { readonly kind: 'owner' }
  | ({ readonly kind: 'uouowork-user'; readonly legacyOwner?: true; readonly legacyWorkspaceIds?: ReadonlySet<string> } & WorkspaceOwner)
  | { readonly kind: 'denied' }

/** Account plugin capability used to resolve the active tenant from a verified user id. */
interface ActiveTenantProvider {
  /** @param userId - verified account id from the Remote principal. @returns active tenant and issuing origin, or undefined. */
  activeTenantForUser(userId: string): { readonly tenantId: string; readonly origin: string } | undefined
  /** @returns the signed-in Host owner account's active Uouo identity and tenant, or undefined before sign-in. */
  activeOwnerScope?(): { readonly userId: string; readonly tenantId: string | null; readonly origin: string } | undefined
  /** @param tenantId - active tenant id. @returns legacy ownerless Workspace ids belonging to the tenant. */
  ownerLegacyWorkspaceIds?(tenantId: string): readonly string[]
}

/**
 * Resolve owner or verified Uouo Work identity; every other principal fails closed.
 * @param ctx - invocation context that carries the verified principal and account service.
 * @returns the Host owner, active user-and-tenant tuple, or a denied scope.
 */
export function workspaceCallerScope(ctx: Context): WorkspaceCallerScope {
  const principal = principalOf(ctx.invocation)
  if (principal === undefined) {
    const account: unknown = ctx.get('uouoAccount')
    if (isOwnerScopeProvider(account)) {
      const owner = account.activeOwnerScope()
      if (owner === undefined) return { kind: 'owner' }
      if (owner.tenantId === null || owner.userId.length === 0 || owner.origin.length === 0) return { kind: 'denied' }
      const legacyWorkspaceIds = isLegacyWorkspaceProvider(account)
        ? new Set(account.ownerLegacyWorkspaceIds(owner.tenantId))
        : new Set<string>()
      return {
        kind: 'uouowork-user',
        legacyOwner: true,
        legacyWorkspaceIds,
        userId: brandString<WorkspaceOwnerId>(owner.userId),
        tenantId: brandString<WorkspaceOwnerTenantId>(owner.tenantId),
        origin: owner.origin,
      }
    }
    return { kind: 'owner' }
  }
  const kind: unknown = Reflect.get(principal, 'kind')
  if (kind !== 'uouowork-user') return { kind: 'owner' }
  const userId: unknown = Reflect.get(principal, 'userId')
  if (typeof userId !== 'string' || userId.length === 0) return { kind: 'denied' }
  const account: unknown = ctx.get('uouoAccount')
  if (!isActiveTenantProvider(account)) return { kind: 'denied' }
  const tenant = account.activeTenantForUser(userId)
  if (tenant === undefined || tenant.tenantId.length === 0 || tenant.origin.length === 0) return { kind: 'denied' }
  const owner = isOwnerScopeProvider(account) ? account.activeOwnerScope() : undefined
  const legacyOwner = owner !== undefined && owner.userId === userId && owner.origin === tenant.origin
  const legacyWorkspaceIds = legacyOwner && isLegacyWorkspaceProvider(account)
    ? new Set(account.ownerLegacyWorkspaceIds(tenant.tenantId)) : undefined
  return {
    kind: 'uouowork-user',
    userId: brandString<WorkspaceOwnerId>(userId),
    tenantId: brandString<WorkspaceOwnerTenantId>(tenant.tenantId),
    origin: tenant.origin,
    ...(legacyOwner ? { legacyOwner: true } : {}),
    ...(legacyWorkspaceIds !== undefined ? { legacyWorkspaceIds } : {}),
  }
}

/**
 * Whether one durable Workspace belongs to the caller.
 * @param ctx - invocation context that carries the current caller identity.
 * @param workspace - durable Workspace row to check.
 * @returns true for Host-owned calls or an exact account, tenant, and origin match.
 */
export function workspaceIsAccessible(ctx: Context, workspace: Workspace): boolean {
  return workspaceScopeAllows(workspaceCallerScope(ctx), workspace)
}

/**
 * Apply an identity captured at Remote method entry to one Workspace row.
 * @param scope - caller identity captured at method entry.
 * @param workspace - durable Workspace row to check.
 * @returns whether the captured identity owns the Workspace.
 */
export function workspaceScopeAllows(scope: WorkspaceCallerScope, workspace: Workspace): boolean {
  if (scope.kind === 'owner') return true
  if (scope.kind !== 'uouowork-user') return false
  if (workspace.ownerUserId === scope.userId
    && workspace.ownerTenantId === scope.tenantId
    && workspace.ownerOrigin === scope.origin) return true
  return scope.legacyOwner === true
    && workspace.ownerUserId === undefined
    && workspace.ownerTenantId === undefined
    && workspace.ownerOrigin === undefined
    && scope.legacyWorkspaceIds?.has(workspace.id) === true
}

function isActiveTenantProvider(value: unknown): value is ActiveTenantProvider {
  return typeof value === 'object' && value !== null
    && typeof Reflect.get(value, 'activeTenantForUser') === 'function'
}

function isOwnerScopeProvider(value: unknown): value is ActiveTenantProvider & Required<Pick<ActiveTenantProvider, 'activeOwnerScope'>> {
  return typeof value === 'object' && value !== null
    && typeof Reflect.get(value, 'activeOwnerScope') === 'function'
}

function isLegacyWorkspaceProvider(value: unknown): value is ActiveTenantProvider & Required<Pick<ActiveTenantProvider, 'ownerLegacyWorkspaceIds'>> {
  return typeof value === 'object' && value !== null
    && typeof Reflect.get(value, 'ownerLegacyWorkspaceIds') === 'function'
}
