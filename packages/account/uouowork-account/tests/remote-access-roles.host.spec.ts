import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { RemoteAccessAction, RemoteAccessResource } from '@deepseek-ai/dsh-api-remote-access'
import RemoteAccessService from '@deepseek-ai/dsh-api-remote-access'
import type { PrincipalMap } from '@deepseek-ai/dsh-typert-protocol'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { WorkspaceId, WorkspaceOwnerId, WorkspaceOwnerTenantId } from '@deepseek-ai/dsh-workspace/types'
import type {} from '../src/index.ts'
import {
  OWN_SESSION_ROLE, OWN_SESSION_WORKSPACE_FILES_ROLE, OWN_WORKSPACE_ROLE,
  USER_ACCOUNT_SCOPE_ROLE, USER_GLOBAL_ROLE, USER_TENANT_GLOBAL_ROLE,
  uouoworkAccountScopeId, workspaceBindingsForTenant, workspaceFilesCondition,
} from '../src/access-roles.ts'
import type { UouoUserId } from '../src/types.ts'

const roots: Context[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map(ctx => ctx.fiber.dispose()))
})

describe('Uouo Work access roles', () => {
  it('binds only Workspaces owned by the verified account, origin, and active tenant', () => {
    const userId = brandString<WorkspaceOwnerId>('user-2')
    const tenantId = brandString<WorkspaceOwnerTenantId>('tenant-a')
    const workspaceId = brandString<WorkspaceId>('tenant-a-workspace')
    const workspaces = [
      { id: workspaceId, ownerUserId: userId, ownerTenantId: tenantId, ownerOrigin: 'https://uouo.example' },
      { id: brandString<WorkspaceId>('tenant-b-workspace'), ownerUserId: userId,
        ownerTenantId: brandString<WorkspaceOwnerTenantId>('tenant-b'), ownerOrigin: 'https://uouo.example' },
      { id: brandString<WorkspaceId>('other-origin-workspace'), ownerUserId: userId,
        ownerTenantId: tenantId, ownerOrigin: 'https://other.example' },
      { id: brandString<WorkspaceId>('other-user-workspace'), ownerUserId: brandString<WorkspaceOwnerId>('user-3'),
        ownerTenantId: tenantId, ownerOrigin: 'https://uouo.example' },
      { id: brandString<WorkspaceId>('legacy-workspace'), ownerUserId: userId },
    ]

    expect(workspaceBindingsForTenant(workspaces, userId, tenantId, 'https://uouo.example')).toEqual([
      { role: OWN_WORKSPACE_ROLE, resource: { kind: 'workspace', id: workspaceId } },
    ])
  })

  it('keeps account settings scoped and withholds Host-wide plugin management from signed-in users', () => {
    expect(USER_GLOBAL_ROLE.actions).toEqual(expect.arrayContaining([
      'remoteConnection/status',
      'remoteConnection/create',
      'remoteConnection/cancel',
      'agentPresets/list',
      'agentPresets/read',
      'agentPresets/composed',
      'pluginManager/listBundles',
      'pluginManager/listPlugins',
      'pluginInventory/list',
      'pluginRegistryProbe/fastest',
      'pluginEvents/follow',
    ]))
    expect(USER_GLOBAL_ROLE.actions).not.toEqual(expect.arrayContaining([
      'pluginManager/installBundle', 'pluginManager/updateBundle', 'pluginManager/removeBundle',
      'pluginManager/setPluginEnabled', 'pluginManager/setBundleEnabled', 'event:plugin-manager/install-log',
    ]))
    expect(USER_ACCOUNT_SCOPE_ROLE.actions).toEqual(expect.arrayContaining([
      'settings/describe', 'settings/update', 'credentials/set', 'schedule/create', 'models/catalog',
      'uouoworkAccount/listCapabilities',
      'speech/catalog', 'speech/follow', 'speech/configure', 'speech/prepare', 'speech/cancelPreparation', 'speech/transcribe',
    ]))
    expect(USER_TENANT_GLOBAL_ROLE.actions).toEqual(expect.arrayContaining([
      'session/list', 'session/search', 'session/control', 'session/follow',
      'workspace/create', 'workspace/initializeDefault', 'workspace/follow',
      'settings/describe', 'settings/update', 'credentials/set', 'schedule/create', 'schedule/list',
      'uouoworkAccount/listCapabilities', 'speech/follow', 'speech/cancelPreparation',
      'directoryPicker/list', 'directoryPicker/createDirectory',
      'permissionPresets/catalog',
    ]))
    expect(USER_TENANT_GLOBAL_ROLE.actions).not.toContain('models/initializeDefaultModel')
    expect(USER_TENANT_GLOBAL_ROLE.actions).not.toContain('directoryPicker/pick')
    expect(USER_GLOBAL_ROLE.actions).not.toContain('directoryPicker/list')
    expect(USER_GLOBAL_ROLE.actions).not.toContain('directoryPicker/createDirectory')
    expect(USER_GLOBAL_ROLE.actions).not.toContain('uouoworkAccount/listCapabilities')
  })

  it('keeps tenant scope identities distinct for each origin, tenant, and user', () => {
    const scope = uouoworkAccountScopeId('user-2', 'tenant-a', 'https://uouo.example')
    expect(scope).not.toBe(uouoworkAccountScopeId('user-2', 'tenant-b', 'https://uouo.example'))
    expect(scope).not.toBe(uouoworkAccountScopeId('user-3', 'tenant-a', 'https://uouo.example'))
    expect(scope).not.toBe(uouoworkAccountScopeId('user-2', 'tenant-a', 'https://other.example'))
  })

  it('does not grant account users Host shell, unrestricted file, command, or cross-session attachment access', () => {
    expect(OWN_SESSION_ROLE.actions).toEqual(expect.arrayContaining([
      'goals/create', 'goals/get', 'fileReferences/list', 'sessionReferenceResolver/candidates',
      'session/attachment',
      'sidechat/fork', 'sidechat/archiveUnused',
      'subagents/prompt', 'subagents/interruptByUser', 'subagents/selectModelByUser',
    ]))
    expect(OWN_SESSION_ROLE.actions).not.toEqual(expect.arrayContaining([
      'commands/execute', 'terminal/create', 'terminal/attach',
      'workspaceFiles/read', 'workspaceFiles/readBytes', 'workspaceFiles/stat', 'workspaceFiles/list',
      'workspaceFiles/search', 'workspaceFiles/changes',
    ]))
  })

  it('admits Workspace membership, ordering, and archive actions on owned Sessions', async () => {
    const ctx = new Context()
    roots.push(ctx)
    await ctx.plugin(TypertRegistry)
    await ctx.plugin(RemoteAccessService)

    const userId = brandString<UouoUserId>('user-2')
    const sessionId = brandString<SessionId>('blank-session')
    const workspaceId = brandString<WorkspaceId>('default-workspace')
    const principal: PrincipalMap['uouowork-user'] = { kind: 'uouowork-user', userId }
    ctx.remoteAccess.registerPolicy('uouowork-user', {
      bindings: () => [
        { role: OWN_SESSION_ROLE, resource: { kind: 'session', id: sessionId } },
        { role: OWN_WORKSPACE_ROLE, resource: { kind: 'workspace', id: workspaceId } },
      ],
    })

    expect(ctx.remoteAccess.decide({
      principal,
      action: 'workspace/follow',
      resources: [{ kind: 'session', id: sessionId }],
    })).toEqual({ kind: 'allow' })
    expect(ctx.remoteAccess.decide({
      principal,
      action: 'workspace/archiveSession',
      resources: [{ kind: 'session', id: sessionId }],
    })).toEqual({ kind: 'allow' })
    expect(ctx.remoteAccess.decide({
      principal,
      action: 'workspace/insertSessionBefore',
      resources: [{ kind: 'session', id: sessionId }, { kind: 'workspace', id: workspaceId }],
    })).toEqual({ kind: 'allow' })
    expect(ctx.remoteAccess.decide({
      principal,
      action: 'agentPresets/select',
      resources: [{ kind: 'session', id: sessionId }],
    })).toEqual({ kind: 'allow' })
    expect(ctx.remoteAccess.decide({
      principal,
      action: 'agentPresets/composed',
      resources: [{ kind: 'session', id: sessionId }],
    })).toEqual({ kind: 'allow' })
  })

  it('requires tenant grants and verified account scope for tenant operations', async () => {
    const ctx = new Context()
    roots.push(ctx)
    await ctx.plugin(TypertRegistry)
    await ctx.plugin(RemoteAccessService)

    const userId = brandString<UouoUserId>('user-2')
    const scopeId = uouoworkAccountScopeId(userId, 'tenant-a', 'https://uouo.example')
    const principal: PrincipalMap['uouowork-user'] = { kind: 'uouowork-user', userId }
    const bindings = [
      { role: USER_GLOBAL_ROLE, resource: { kind: 'global' as const } },
      { role: USER_TENANT_GLOBAL_ROLE, resource: { kind: 'global' as const } },
      { role: USER_ACCOUNT_SCOPE_ROLE, resource: { kind: 'uouoworkAccountScope' as const, id: scopeId } },
    ]
    let accountScopeGranted = true
    ctx.remoteAccess.registerPolicy('uouowork-user', {
      bindings: () => accountScopeGranted
        ? bindings
        : bindings.filter(binding => binding.role !== USER_ACCOUNT_SCOPE_ROLE),
      requiredResources: () => [{ kind: 'uouoworkAccountScope', id: scopeId }],
    })

    expect(ctx.remoteAccess.decide({ principal, action: 'speech/follow', resources: [{ kind: 'global' }] }))
      .toEqual({ kind: 'allow' })
    expect(ctx.remoteAccess.decide({ principal, action: 'web/listProviders', resources: [{ kind: 'global' }] }))
      .toEqual({ kind: 'allow' })
    expect(ctx.remoteAccess.decide({ principal, action: 'settings/update', resources: [{ kind: 'global' }] }))
      .toEqual({ kind: 'allow' })
    expect(ctx.remoteAccess.decide({ principal, action: 'directoryPicker/list', resources: [{ kind: 'global' }] }))
      .toEqual({ kind: 'allow' })
    expect(ctx.remoteAccess.decide({
      principal, action: 'directoryPicker/createDirectory', resources: [{ kind: 'global' }],
    })).toEqual({ kind: 'allow' })
    expect(ctx.remoteAccess.decide({ principal, action: 'directoryPicker/pick', resources: [{ kind: 'global' }] }))
      .toEqual({ kind: 'deny', reason: 'no-allow' })
    expect(ctx.remoteAccess.decide({ principal, action: 'pluginManager/removeBundle', resources: [{ kind: 'global' }] }))
      .toEqual({ kind: 'allow' })
    expect(ctx.remoteAccess.decide({ principal, action: 'models/initializeDefaultModel', resources: [{ kind: 'global' }] }))
      .toEqual({ kind: 'deny', reason: 'no-allow' })
    const otherScope = uouoworkAccountScopeId(userId, 'tenant-b', 'https://uouo.example')
    expect(ctx.remoteAccess.decide({
      principal,
      action: 'speech/follow',
      resources: [{ kind: 'uouoworkAccountScope', id: otherScope }],
    })).toEqual({ kind: 'deny', reason: 'no-allow' })
    accountScopeGranted = false
    expect(ctx.remoteAccess.decide({ principal, action: 'directoryPicker/list', resources: [{ kind: 'global' }] }))
      .toEqual({ kind: 'deny', reason: 'no-allow' })
    expect(ctx.remoteAccess.decide({
      principal, action: 'directoryPicker/createDirectory', resources: [{ kind: 'global' }],
    })).toEqual({ kind: 'deny', reason: 'no-allow' })
  })

  it("allows reuse of a user's blank Session inside their own Workspace", async () => {
    const ctx = new Context()
    roots.push(ctx)
    await ctx.plugin(TypertRegistry)
    await ctx.plugin(RemoteAccessService)

    const userId = brandString<UouoUserId>('user-2')
    const sessionId = brandString<SessionId>('blank-session')
    const workspaceId = brandString<WorkspaceId>('default-workspace')
    const principal: PrincipalMap['uouowork-user'] = { kind: 'uouowork-user', userId }
    const resources: RemoteAccessResource[] = [
      { kind: 'session', id: sessionId },
      { kind: 'workspace', id: workspaceId },
    ]
    ctx.remoteAccess.registerPolicy('uouowork-user', {
      bindings: () => [
        { role: OWN_SESSION_ROLE, resource: { kind: 'session', id: sessionId } },
        { role: OWN_WORKSPACE_ROLE, resource: { kind: 'workspace', id: workspaceId } },
      ],
    })

    expect(ctx.remoteAccess.decide({ principal, action: 'session/create', resources })).toEqual({ kind: 'allow' })
  })

  it('confines owned-session file previews to the account Workspace directories', async () => {
    const ctx = new Context()
    roots.push(ctx)
    await ctx.plugin(TypertRegistry)
    await ctx.plugin(RemoteAccessService)

    const userId = brandString<UouoUserId>('user-2')
    const sessionId = brandString<SessionId>('owned-session')
    const scopeId = uouoworkAccountScopeId(userId, 'tenant-a', 'https://uouo.example')
    const principal: PrincipalMap['uouowork-user'] = { kind: 'uouowork-user', userId }
    const root = '/Users/me/Documents/harness/accounts/key/tenants/tenant-a'
    const condition = workspaceFilesCondition([`${root}/default-workspace`, root])
    ctx.remoteAccess.registerPolicy('uouowork-user', {
      bindings: () => [
        { role: OWN_SESSION_ROLE, resource: { kind: 'session', id: sessionId } },
        { role: OWN_SESSION_WORKSPACE_FILES_ROLE, resource: { kind: 'session', id: sessionId }, condition },
        { role: USER_ACCOUNT_SCOPE_ROLE, resource: { kind: 'uouoworkAccountScope', id: scopeId } },
      ],
      requiredResources: () => [{ kind: 'uouoworkAccountScope', id: scopeId }],
    })

    const ask = (path: string, action: RemoteAccessAction = 'workspaceFiles/read') => ctx.remoteAccess.decide({
      principal, action,
      resources: [{ kind: 'session', id: sessionId }],
      args: { workspaceFileScopeId: sessionId, path },
    })
    expect(ask(`${root}/default-workspace/report.md`)).toEqual({ kind: 'allow' })
    expect(ask('default-workspace/report.md')).toEqual({ kind: 'allow' })
    expect(ask(`${root}/default-workspace/report.md`, 'workspaceFiles/readBytes')).toEqual({ kind: 'allow' })
    expect(ask(`${root}/default-workspace/report.md`, 'officeKit/render')).toEqual({ kind: 'allow' })
    expect(ask('/etc/passwd')).toEqual({ kind: 'deny', reason: 'outside-workspace' })
    expect(ask(`${root}/../other-tenant/report.md`)).toEqual({ kind: 'deny', reason: 'outside-workspace' })
    expect(ask('../../etc/passwd')).toEqual({ kind: 'deny', reason: 'outside-workspace' })
    expect(ctx.remoteAccess.decide({
      principal, action: 'workspaceFiles/search',
      resources: [{ kind: 'session', id: sessionId }],
      args: { workspaceFileScopeId: sessionId, request: { query: 'report' } },
    })).toEqual({ kind: 'allow' })
    expect(ctx.remoteAccess.decide({
      principal, action: 'workspaceFiles/read',
      resources: [{ kind: 'session', id: brandString<SessionId>('other-session') }],
      args: { workspaceFileScopeId: 'other-session', path: `${root}/default-workspace/report.md` },
    })).toEqual({ kind: 'deny', reason: 'no-allow' })
  })
})
