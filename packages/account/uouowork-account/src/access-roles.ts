/** Remote access roles for one verified Uouo Work user. */
import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { RemoteAccessCondition, RemoteAccessRole } from '@deepseek-ai/dsh-api-remote-access'
import type { RemoteAccessBinding } from '@deepseek-ai/dsh-api-remote-access'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Workspace, WorkspaceOwnerId, WorkspaceOwnerTenantId } from '@deepseek-ai/dsh-workspace/types'
import type { RemoteAccessAction } from '@deepseek-ai/dsh-api-remote-access'
import type { UouoAccountScopeId } from './types.ts'

/** Account and safe discovery actions available before a tenant is selected. */
const USER_GLOBAL_ACTIONS = [
  'remoteConnection/status', 'remoteConnection/create', 'remoteConnection/cancel',
  'agentPresets/list', 'agentPresets/read', 'agentPresets/composed',
  'uouoworkAccount/getSnapshot', 'uouoworkAccount/getAvatar', 'uouoworkAccount/setAvatar',
  'uouoworkAccount/getPreferences', 'uouoworkAccount/setPreferences', 'uouoworkAccount/getServiceOrigin',
  'uouoworkAccount/watch', 'uouoworkAccount/startLogin', 'uouoworkAccount/startHostLinkReauthentication', 'uouoworkAccount/cancelLogin',
  'uouoworkAccount/listTenants', 'uouoworkAccount/switchTenant',
  'uouoworkAccount/logout',
  'pluginManager/readBundleDetail', 'pluginManager/listPlugins', 'pluginManager/listBundles',
  'pluginManager/registries', 'pluginManager/inspect', 'pluginManager/listVersions',
  'pluginInventory/list', 'pluginRegistryProbe/fastest',
  // Browser clients follow the public client-module graph so tenant-scoped plugin changes apply without a reload.
  'pluginEvents/follow',
] satisfies readonly RemoteAccessAction[]

const USER_ACCOUNT_ACTIONS = [
  'session/list', 'session/search', 'session/create', 'session/control', 'session/follow',
  'workspace/follow', 'workspace/create', 'workspace/initializeDefault', 'models/catalog',
  'llm/listProviders', 'llm/listConfigurableProviders', 'llm/discoverModels',
  'web/listProviders',
  'agentPresets/select',
  'uouoworkAccount/listCapabilities',
  'uouoworkAccount/listHostConnections', 'uouoworkAccount/renameHostConnection',
  'uouoworkAccount/createHostLinkChallenge', 'uouoworkAccount/completeHostLinkChallenge',
  'uouoworkAccount/selectHostConnection', 'uouoworkAccount/unlinkHostConnection',
  'settings/describe', 'settings/update', 'settings/replace', 'settings/mutate',
  'credentials/describe', 'credentials/set', 'credentials/unset',
  'schedule/deliveryLimits', 'schedule/create', 'schedule/list', 'schedule/catalog', 'schedule/view',
  'schedule/history', 'schedule/run', 'schedule/deleteInactive', 'schedule/edit',
  'pluginManager/setPluginEnabled', 'pluginManager/setBundleEnabled', 'pluginManager/removeBundle',
] satisfies readonly RemoteAccessAction[]

/** Global-resource operations whose data or mutations are scoped to the active account and tenant. */
const USER_TENANT_GLOBAL_ACTIONS = [
  ...USER_ACCOUNT_ACTIONS,
  'directoryPicker/list', 'directoryPicker/createDirectory',
  'permissionPresets/catalog',
  'speech/catalog', 'speech/follow', 'speech/configure', 'speech/prepare', 'speech/cancelPreparation', 'speech/transcribe',
] satisfies readonly RemoteAccessAction[]

const OWNER_USER_GLOBAL_ACTIONS = [
  'cuaAccess/animationsAvailable', 'cuaAccess/applicationIcons', 'cuaAccess/applications',
  'cuaAccess/enablePersistentPtc', 'cuaAccess/openSettings', 'cuaAccess/previewAvailable',
  'cuaAccess/ptcConfiguration', 'cuaAccess/requestPermission', 'cuaAccess/retryApproval',
  'cuaAccess/revoke', 'cuaAccess/setSystemInputBlocked', 'cuaAccess/systemInputConfiguration',
  'cuaAccess/systemStatus',
] satisfies readonly RemoteAccessAction[]

/** Host owner computer-use controls admitted only for the signed-in Uouo account matching the Host owner. */
export const OWNER_USER_GLOBAL_ROLE: RemoteAccessRole<'global'> = {
  name: 'uouowork-account:owner-user-global', resource: 'global', actions: OWNER_USER_GLOBAL_ACTIONS,
}

/** Global actions available before a tenant has been selected, limited to account and safe discovery operations. */
export const USER_GLOBAL_ROLE: RemoteAccessRole<'global'> = {
  name: 'uouowork-account:user-global', resource: 'global', actions: USER_GLOBAL_ACTIONS,
}

/** Global-resource operations admitted only while this principal has an active tenant. */
export const USER_TENANT_GLOBAL_ROLE: RemoteAccessRole<'global'> = {
  name: 'uouowork-account:user-tenant-global', resource: 'global', actions: USER_TENANT_GLOBAL_ACTIONS,
}

/** Canonical resource identity shared by RemoteAccess and account-scoped Settings. */
export function uouoworkAccountScopeId(
  userId: string,
  tenantId: string,
  origin: string,
): UouoAccountScopeId {
  return brandString<UouoAccountScopeId>(JSON.stringify([origin, tenantId, userId]))
}

/** Actions granted on Sessions already bound to this user's account. */
export const OWN_SESSION_ROLE: RemoteAccessRole<'session'> = {
  name: 'uouowork-account:owned-session', resource: 'session', actions: [
    'session/list', 'session/control', 'session/create', 'session/projections', 'session/search', 'session/selectModel', 'session/attachment', 'models/catalog', 'session/rename',
    'session/fork', 'session/prompt', 'session/updateQueue', 'session/cancel', 'session/events',
    'session/observeEvent', 'session/observeProjections', 'session/state', 'session/observeState', 'session/wait',
    'session/follow', 'fileUploads/upload', 'session/uploadFileBinary',
    'permissionPresets/set',
    'cuaAccess/sessionAppIcon', 'cuaAccess/sessionApps',
    'goals/get', 'goals/create', 'goals/edit', 'goals/pause', 'goals/resume', 'goals/complete', 'goals/clear', 'goals/remoteExportCreate',
    'userQuestions/answer', 'userQuestions/attachWait',
    'actionCards/act', 'commands/list', 'agentTeams/setEnabled',
    'sidechat/fork', 'sidechat/archiveUnused',
    'subagents/prompt', 'subagents/interruptByUser', 'subagents/selectModelByUser',
    'sessionFeedback/record', 'messageFeedback/list', 'messageFeedback/put', 'messageFeedback/delete',
    'job/list', 'job/follow', 'job/kill',
    'skills/list', 'fileReferences/list', 'sessionReferenceResolver/candidates',
    'agentPresets/select', 'agentPresets/composed',
    'workspace/follow', 'workspace/insertSessionBefore', 'workspace/archiveSession',
    'workspace/unarchiveSession', 'workspace/pinSession', 'workspace/unpinSession',
    'event:api-session/activity', 'event:api-session/added', 'event:api-session/error',
    'event:api-session/removed', 'event:api-session/status',
  ],
}

/**
 * File preview actions granted on owned Sessions, confined to the account's
 * Workspace directories by {@link workspaceFilesCondition}. Kept separate from
 * `OWN_SESSION_ROLE` so the account-scope role cannot widen it.
 */
export const OWN_SESSION_WORKSPACE_FILES_ROLE: RemoteAccessRole<'session'> = {
  name: 'uouowork-account:owned-session-workspace-files', resource: 'session', actions: [
    'workspaceFiles/read', 'workspaceFiles/readBytes', 'workspaceFiles/stat', 'workspaceFiles/list',
    'workspaceFiles/changes', 'workspaceFiles/search', 'officeKit/render',
  ],
}

/**
 * Confine file reads to Workspaces owned by the verified account and tenant.
 * @param roots - absolute paths of owned Workspace directories.
 * @returns a condition admitting only paths inside one of those roots.
 */
export function workspaceFilesCondition(
  roots: readonly string[],
): RemoteAccessCondition<'session'> {
  const allowedRoots = roots.map(root => resolve(root))
  return ({ action, args }) => {
    // Snapshot grants and Session list filtering ask without call arguments;
    // `workspaceFiles/search` stays inside the addressed Session's root by construction.
    if (args === undefined || action === 'workspaceFiles/search') return { kind: 'allow' }
    const path = args['path']
    if (typeof path !== 'string' || path.length === 0 || path.includes('\0')) {
      return { kind: 'deny', reason: 'outside-workspace' }
    }
    for (const root of allowedRoots) {
      const candidate = isAbsolute(path) ? resolve(path) : resolve(root, path)
      const descent = relative(root, candidate)
      if (descent !== '..' && !descent.startsWith(`..${sep}`) && !isAbsolute(descent)) {
        return { kind: 'allow' }
      }
    }
    return { kind: 'deny', reason: 'outside-workspace' }
  }
}

/** Actions granted on Workspaces owned by this user. */
export const OWN_WORKSPACE_ROLE: RemoteAccessRole<'workspace'> = {
  name: 'uouowork-account:owned-workspace', resource: 'workspace', actions: [
    'workspace/follow', 'workspace/rename', 'workspace/delete', 'workspace/insertBefore',
    'workspace/insertSessionBefore', 'workspace/archiveAllSessions', 'session/create',
  ],
}

/**
 * Account, Session, and Workspace actions still require this verified user and
 * active tenant when one exists. Session file actions are additionally confined
 * to owned Workspace directories by their Session binding's condition.
 */
export const USER_ACCOUNT_SCOPE_ROLE: RemoteAccessRole<'uouoworkAccountScope'> = {
  name: 'uouowork-account:user-tenant', resource: 'uouoworkAccountScope', actions: [
    ...USER_GLOBAL_ACTIONS,
    ...USER_TENANT_GLOBAL_ACTIONS,
    ...OWN_SESSION_ROLE.actions,
    ...OWN_SESSION_WORKSPACE_FILES_ROLE.actions,
    ...OWN_WORKSPACE_ROLE.actions,
  ],
}

/** Host owner controls also require the matching owner's active account scope. */
export const OWNER_USER_ACCOUNT_SCOPE_ROLE: RemoteAccessRole<'uouoworkAccountScope'> = {
  name: 'uouowork-account:owner-user-tenant', resource: 'uouoworkAccountScope', actions: OWNER_USER_GLOBAL_ACTIONS,
}

/** One Workspace's owner fields used to construct tenant-specific bindings. */
type WorkspaceBindingCandidate = Pick<Workspace, 'id' | 'ownerUserId' | 'ownerTenantId' | 'ownerOrigin'>

/**
 * Build bindings only for Workspaces owned by the active account and tenant.
 * @param workspaces - durable Workspace rows available on this Host.
 * @param userId - verified account id from the signed Remote principal.
 * @param tenantId - active tenant selected for that account.
 * @param origin - canonical Uouo Work origin that issued the account id.
 * @returns owned Workspace resources admitted to RemoteAccess.
 */
export function workspaceBindingsForTenant(
  workspaces: readonly WorkspaceBindingCandidate[],
  userId: WorkspaceOwnerId,
  tenantId: WorkspaceOwnerTenantId,
  origin: string,
): readonly RemoteAccessBinding[] {
  return workspaces
    .filter(workspace => workspace.ownerUserId === userId
      && workspace.ownerTenantId === tenantId && workspace.ownerOrigin === origin)
    .map((workspace): RemoteAccessBinding => ({
      role: OWN_WORKSPACE_ROLE,
      resource: { kind: 'workspace', id: workspace.id },
    }))
}
