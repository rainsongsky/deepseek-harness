/**
 * Uouo Work Session creation publishes its catalog row only after the account
 * binding makes the new Session visible to the active account and tenant.
 */

import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { PeerId, Principal, RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace'
import { describe, expect, it, vi } from 'vitest'
import type { SessionSummary } from '../src/types.ts'
import { createSessionTestController } from './test-remote.ts'

const USER_ID = 'u2'
const TENANT_ID = 'tenant-a'
const ORIGIN = 'https://work.example'

function userContext(ctx: Context, principal: Principal): Context {
  const signal = new AbortController().signal
  const invocation: RemoteInvocation = {
    request: { namespace: 'session', method: 'create', args: {} },
    service: 'sessionController',
    peer: {
      id: 'workspace-session-peer' as PeerId, ctx, principal, interactions: 'answer', signal, dispose: async () => {},
    },
    signal,
    uplink: <In>(): AsyncIterable<In> => ({ [Symbol.asyncIterator]: () => ({ next: async () => ({ done: true, value: undefined }) }) }),
  }
  return ctx.extend({ invocation })
}

describe('Uouo Work workspace Session creation', () => {
  it('preserves a typed account-binding refusal for a named Session', async () => {
    const ctx = new Context()
    await ctx.plugin(TypertRegistry)
    await mountAgentLoopTestDependencies(ctx)
    await mountAgentLoopTestHarness(ctx)
    ctx.provide('uouoAccount', {
      waitForSessionCatalogReady: async () => {},
      activeTenantForUser: () => ({ tenantId: TENANT_ID, origin: ORIGIN }),
      bindSessionForCurrentAccount: async () => {
        throw new RemoteError('session/account-unbound', 'This Session belongs to another account.', {})
      },
    } as never)
    await createSessionTestController(ctx, {
      defaultModelSelection: () => ({ provider: 'p', model: 'm' }),
      cwd: '/tmp',
    })
    try {
      await expect(ctx.sessionController.create({
        sessionId: 'stale-blank' as SessionId,
      })).rejects.toMatchObject({ code: 'session/account-unbound' })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('allows creating a Session in a legacy Workspace only for its matching owner user', async () => {
    const ctx = new Context()
    await ctx.plugin(TypertRegistry)
    await mountAgentLoopTestDependencies(ctx)
    await mountAgentLoopTestHarness(ctx)

    const workspaceId = brandString<WorkspaceId>('legacy-workspace')
    const workspace = {
      id: workspaceId,
      title: 'deepseekharness',
      path: '/tmp',
      sessionIds: [] as SessionId[],
      attachSession: (sessionId: SessionId) => {
        workspace.sessionIds.push(sessionId)
        return Promise.resolve()
      },
    }
    ctx.provide('workspaceRegistry', {
      get: (id: WorkspaceId) => id === workspaceId ? workspace : undefined,
      list: () => [workspace],
      archivedSessionIds: [],
    } as never)
    const bound: SessionId[] = []
    ctx.provide('uouoAccount', {
      activeTenantForUser: () => ({ tenantId: TENANT_ID, origin: ORIGIN }),
      activeOwnerScope: () => ({ userId: USER_ID, tenantId: TENANT_ID, origin: ORIGIN }),
      ownerLegacyWorkspaceIds: (tenantId: string) => tenantId === TENANT_ID ? [workspaceId] : [],
      bindSessionForCurrentAccount: async (sessionId: SessionId) => { bound.push(sessionId) },
    } as never)

    await createSessionTestController(ctx, {
      defaultModelSelection: () => ({ provider: 'p', model: 'm' }),
      cwd: '/tmp',
    })
    try {
      const result = await userContext(ctx, { kind: 'uouowork-user', userId: USER_ID }).sessionController.create({ workspaceId })
      expect(bound).toEqual([result.sessionId])
      expect(workspace.sessionIds).toEqual([result.sessionId])
      await expect(userContext(ctx, { kind: 'uouowork-user', userId: 'other-user' }).sessionController.create({ workspaceId }))
        .rejects.toMatchObject({ code: 'workspace/not-found' })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('announces the new Session after binding it to the calling account', async () => {
    const ctx = new Context()
    await ctx.plugin(TypertRegistry)
    await mountAgentLoopTestDependencies(ctx)
    await mountAgentLoopTestHarness(ctx)

    const workspaceId = brandString<WorkspaceId>('default-workspace')
    const workspace = {
      id: workspaceId,
      title: '默认工作区',
      path: '/tmp',
      ownerUserId: USER_ID,
      ownerTenantId: TENANT_ID,
      ownerOrigin: ORIGIN,
      sessionIds: [] as SessionId[],
      attachSession: (sessionId: SessionId) => {
        workspace.sessionIds.push(sessionId)
        return Promise.resolve()
      },
    }
    ctx.provide('workspaceRegistry', {
      get: (id: WorkspaceId) => id === workspaceId ? workspace : undefined,
      list: () => [workspace],
      archivedSessionIds: [],
    } as never)

    const visible = new Set<SessionId>()
    const order: string[] = []
    ctx.provide('uouoAccount', {
      activeTenantForUser: () => ({ tenantId: TENANT_ID, origin: ORIGIN }),
      bindSessionForCurrentAccount: async (sessionId: SessionId) => {
        order.push('bind')
        visible.add(sessionId)
      },
    } as never)
    ctx.on('api-session/list-visible', (sessionId, next) => visible.has(sessionId) ? next() : false)
    const added = vi.fn((_summary: SessionSummary) => {})
    ctx.on('api-session/added', (summary) => {
      order.push('added')
      added(summary)
    })

    await createSessionTestController(ctx, {
      defaultModelSelection: () => ({ provider: 'p', model: 'm' }),
      cwd: '/tmp',
    })
    try {
      const result = await userContext(ctx, { kind: 'uouowork-user', userId: USER_ID }).sessionController.create({ workspaceId })

      expect(order).toEqual(['bind', 'added'])
      expect(added).toHaveBeenCalledOnce()
      expect(added.mock.calls[0]?.[0]).toMatchObject({
        sessionId: result.sessionId,
        cwd: '/tmp',
        blank: true,
      })
      expect(workspace.sessionIds).toEqual([result.sessionId])
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
