/** Workspace command implementation and stable Remote failure mapping. */

import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import type { Workspace } from '@deepseek-ai/dsh-workspace'
import { workspaceCallerScope, workspaceScopeAllows, type WorkspaceCallerScope } from './caller-scope.ts'
import {
  WorkspaceActiveSessionError,
  WorkspaceActiveSessionsError,
  WorkspaceArchivedSessionPinError,
  WorkspaceMoveInvalidError,
  WorkspaceOrderInvalidError,
  WorkspacePathOwnerConflictError,
  WorkspaceUnknownSessionError,
} from '@deepseek-ai/dsh-workspace'
import { errorMessage } from '@deepseek-ai/dsh-error'
import { RemoteError, remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import { workspaceView } from './feed.ts'
import type {
  WorkspaceArchiveSessionRequest,
  WorkspaceArchiveValue,
  WorkspaceArchiveAllSessionsRequest,
  WorkspaceArchiveAllSessionsValue,
  WorkspaceCreateRequest,
  WorkspaceCreateValue,
  WorkspaceDeleteRequest,
  WorkspaceDeleteValue,
  WorkspaceInsertBeforeRequest,
  WorkspaceInsertSessionBeforeRequest,
  WorkspaceOrderValue,
  WorkspacePinSessionRequest,
  WorkspacePinValue,
  WorkspaceRenameRequest,
  WorkspaceUnarchiveSessionRequest,
  WorkspaceUnpinSessionRequest,
  WorkspaceValue,
} from './types.ts'

/** Implements Workspace mutations against the authoritative registry. */
export class WorkspaceCommands {
  private operationTail = Promise.resolve()

  /**
   * Create or resolve one Workspace over an existing directory.
   * @param ctx - invocation-scoped Host context for the caller.
   * @param request - directory path to register.
   * @returns the Workspace and whether this call created it.
   */
  create(ctx: Context, request: WorkspaceCreateRequest): Promise<WorkspaceCreateValue> {
    const scope = workspaceCallerScope(ctx)
    return this.enqueue(async () => {
      try {
        if (scope.kind === 'denied') {
          throw new RemoteError('remote-access/denied', 'Workspace access denied', {
            action: 'workspace/create', reason: 'no-allow',
          })
        }
        const owner = scope.kind === 'uouowork-user' ? {
          userId: scope.userId, tenantId: scope.tenantId, origin: scope.origin,
        } : undefined
        const existing = await ctx.workspaceRegistry.resolveByPath(request.path, owner)
        if (existing !== undefined) {
          return { workspace: workspaceView(existing), created: false }
        }
        const workspace = await ctx.workspaceRegistry.create(request.path, undefined, owner)
        return { workspace: workspaceView(workspace), created: true }
      } catch (error) {
        if (remoteErrorOf(error) !== undefined) throw error
        if (error instanceof WorkspacePathOwnerConflictError) {
          throw new RemoteError(
            'workspace/path-owned',
            'This directory is already assigned to another account or tenant. Choose a different folder.',
            { path: request.path },
            { cause: error },
          )
        }
        throw new RemoteError(
          'workspace/invalid-path',
          `cannot create a Workspace at "${request.path}": ${errorMessage(error)}`,
          { path: request.path },
          { cause: error },
        )
      }
    })
  }

  /**
   * Rename one Workspace after serializing title ownership checks.
   * @param ctx - invocation-scoped Host context for the caller.
   * @param request - Workspace identity and proposed title.
   * @returns the updated Workspace projection.
   */
  rename(ctx: Context, request: WorkspaceRenameRequest): Promise<WorkspaceValue> {
    const scope = workspaceCallerScope(ctx)
    const title = request.title.trim()
    if (title === '') {
      return Promise.reject(new RemoteError('gateway/bad-request', 'Workspace rename requires a non-blank title', {}))
    }
    return this.enqueue(async () => {
      const workspace = this.requireWorkspace(ctx, request.workspaceId, scope)
      if (title !== workspace.title) {
        if (ctx.workspaceRegistry.list().some(candidate =>
          candidate.id !== workspace.id && candidate.title === title && workspaceScopeAllows(scope, candidate))) {
          throw new RemoteError(
            'workspace/name-conflict',
            `Workspace name '${title}' is already in use`,
            { name: title },
          )
        }
        await workspace.setTitle(title)
      }
      return { workspace: workspaceView(workspace) }
    })
  }

  /**
   * Delete one Workspace registration without deleting its directory or Sessions.
   * @param ctx - invocation-scoped Host context for the caller.
   * @param request - Workspace identity to remove.
   * @returns deletion confirmation.
   */
  delete(ctx: Context, request: WorkspaceDeleteRequest): Promise<WorkspaceDeleteValue> {
    const scope = workspaceCallerScope(ctx)
    return this.enqueue(async () => {
      this.requireWorkspace(ctx, request.workspaceId, scope)
      if (!await ctx.workspaceRegistry.delete(brandString<WorkspaceId>(request.workspaceId))) {
        throw workspaceNotFound(request.workspaceId)
      }
      return { deleted: true }
    })
  }

  /**
   * Move one Workspace within the durable registry order.
   * @param ctx - invocation-scoped Host context for the caller.
   * @param request - moved Workspace and optional anchor.
   * @returns the complete resulting Workspace order.
   */
  async insertBefore(ctx: Context, request: WorkspaceInsertBeforeRequest): Promise<WorkspaceOrderValue> {
    const scope = workspaceCallerScope(ctx)
    this.requireWorkspace(ctx, request.workspaceId, scope)
    if (request.beforeWorkspaceId !== undefined) this.requireWorkspace(ctx, request.beforeWorkspaceId, scope)
    try {
      const workspaceIds = await ctx.workspaceRegistry.insertBefore(
        brandString<WorkspaceId>(request.workspaceId),
        request.beforeWorkspaceId === undefined
          ? undefined
          : brandString<WorkspaceId>(request.beforeWorkspaceId),
      )
      return { workspaceIds: [...workspaceIds] }
    } catch (error) {
      if (!(error instanceof WorkspaceOrderInvalidError)) throw error
      throw workspaceNotFound(error.workspaceId)
    }
  }

  /**
   * Move one accounted Session within a Workspace's manual order.
   * @param ctx - invocation-scoped Host context for the caller.
   * @param request - Workspace, Session, and optional anchor identities.
   * @returns the updated Workspace projection.
   */
  async insertSessionBefore(ctx: Context, request: WorkspaceInsertSessionBeforeRequest): Promise<WorkspaceValue> {
    const scope = workspaceCallerScope(ctx)
    const workspace = this.requireWorkspace(ctx, request.workspaceId, scope)
    this.requireSession(ctx, request.sessionId)
    if (request.beforeSessionId !== undefined) this.requireSession(ctx, request.beforeSessionId)
    try {
      await workspace.insertSessionBefore(request.sessionId, request.beforeSessionId)
    } catch (error) {
      if (!(error instanceof WorkspaceMoveInvalidError)) throw error
      throw new RemoteError(
        'workspace/move-invalid',
        error.message,
        {
          workspaceId: request.workspaceId,
          sessionId: request.sessionId,
          ...request.beforeSessionId === undefined
            ? {}
            : { beforeSessionId: request.beforeSessionId },
        },
        { cause: error },
      )
    }
    return { workspace: workspaceView(workspace) }
  }

  /**
   * Add one known Session to the registry-global archive set. Without
   * `stopActivity` a Session with running work is refused as
   * `workspace/session-active` with the activity the registry's providers
   * reported; with it, the providers stop that work first.
   * @param ctx - invocation-scoped Host context for the caller.
   * @param request - Session identity to archive and whether to stop its work.
   * @returns the complete resulting archive set.
   */
  async archiveSession(ctx: Context, request: WorkspaceArchiveSessionRequest): Promise<WorkspaceArchiveValue> {
    this.requireSession(ctx, request.sessionId)
    try {
      await ctx.workspaceRegistry.archiveSession(
        request.sessionId,
        request.stopActivity === true ? { stopActivity: true } : {},
      )
    } catch (error) {
      if (error instanceof WorkspaceUnknownSessionError) {
        throw new RemoteError('session/not-found', error.message, { sessionId: request.sessionId }, { cause: error })
      }
      if (error instanceof WorkspaceActiveSessionError) {
        throw new RemoteError(
          'workspace/session-active',
          error.message,
          { sessionId: request.sessionId, activity: error.activity },
          { cause: error },
        )
      }
      throw error
    }
    return { archivedSessionIds: [...ctx.workspaceRegistry.archivedSessionIds] }
  }

  /**
   * Archive every unarchived Session one Workspace accounts. When any of them
   * has running work the call is refused as `workspace/sessions-active`
   * without a write, naming every active Session.
   * @param ctx - invocation-scoped Host context for the caller.
   * @param request - Workspace identity.
   * @returns the complete resulting archive set and the Sessions this call archived.
   */
  async archiveAllSessions(
    ctx: Context,
    request: WorkspaceArchiveAllSessionsRequest,
  ): Promise<WorkspaceArchiveAllSessionsValue> {
    const scope = workspaceCallerScope(ctx)
    const workspace = this.requireWorkspace(ctx, request.workspaceId, scope)
    if (!workspace.sessionIds.every(sessionId => ctx.remoteAccess.allows({ kind: 'session', id: sessionId }))) {
      throw workspaceNotFound(request.workspaceId)
    }
    let archived: readonly SessionId[] | undefined
    try {
      archived = await ctx.workspaceRegistry.archiveAllSessions(
        brandString<WorkspaceId>(request.workspaceId),
      )
    } catch (error) {
      if (!(error instanceof WorkspaceActiveSessionsError)) throw error
      throw new RemoteError(
        'workspace/sessions-active',
        error.message,
        { workspaceId: request.workspaceId, sessions: error.sessions },
        { cause: error },
      )
    }
    if (archived === undefined) throw workspaceNotFound(request.workspaceId)
    return {
      archivedSessionIds: [...ctx.workspaceRegistry.archivedSessionIds],
      newlyArchivedSessionIds: [...archived],
    }
  }

  /**
   * Drop one Session from the registry-global archive set. An id that is not
   * archived is not an error: the call is idempotent, so a lost race with
   * another surface resolves as a no-op.
   * @param ctx - invocation-scoped Host context for the caller.
   * @param request - Session identity to unarchive.
   * @returns the complete resulting archive set.
   */
  async unarchiveSession(ctx: Context, request: WorkspaceUnarchiveSessionRequest): Promise<WorkspaceArchiveValue> {
    this.requireSession(ctx, request.sessionId)
    await ctx.workspaceRegistry.unarchiveSession(request.sessionId)
    return { archivedSessionIds: [...ctx.workspaceRegistry.archivedSessionIds] }
  }

  /**
   * Add one known unarchived Session to the registry-global pin set.
   * @param ctx - invocation-scoped Host context for the caller.
   * @param request - Session identity to pin.
   * @returns the complete resulting pin set, most recently pinned first.
   */
  async pinSession(ctx: Context, request: WorkspacePinSessionRequest): Promise<WorkspacePinValue> {
    this.requireSession(ctx, request.sessionId)
    try {
      await ctx.workspaceRegistry.pinSession(request.sessionId)
    } catch (error) {
      if (error instanceof WorkspaceUnknownSessionError) {
        throw new RemoteError('session/not-found', error.message, { sessionId: request.sessionId }, { cause: error })
      }
      if (error instanceof WorkspaceArchivedSessionPinError) {
        throw new RemoteError('gateway/bad-request', error.message, {}, { cause: error })
      }
      throw error
    }
    return { pinnedSessionIds: [...ctx.workspaceRegistry.pinnedSessionIds] }
  }

  /**
   * Drop one Session from the registry-global pin set. An id that is not
   * pinned is not an error: the call is idempotent, so a lost race with
   * another surface resolves as a no-op.
   * @param ctx - invocation-scoped Host context for the caller.
   * @param request - Session identity to unpin.
   * @returns the complete resulting pin set, most recently pinned first.
   */
  async unpinSession(ctx: Context, request: WorkspaceUnpinSessionRequest): Promise<WorkspacePinValue> {
    this.requireSession(ctx, request.sessionId)
    await ctx.workspaceRegistry.unpinSession(request.sessionId)
    return { pinnedSessionIds: [...ctx.workspaceRegistry.pinnedSessionIds] }
  }

  private requireWorkspace(ctx: Context, workspaceId: WorkspaceId, scope: WorkspaceCallerScope): Workspace {
    const workspace = ctx.workspaceRegistry.get(brandString<WorkspaceId>(workspaceId))
    if (workspace === undefined || !workspaceScopeAllows(scope, workspace)) throw workspaceNotFound(workspaceId)
    return workspace
  }

  private requireSession(ctx: Context, sessionId: SessionId): void {
    if (ctx.remoteAccess.allows({ kind: 'session', id: sessionId })) return
    throw new RemoteError('session/not-found', `Session "${sessionId}" not found`, { sessionId })
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.operationTail.then(operation)
    this.operationTail = result.then(() => undefined, () => undefined)
    return result
  }
}

function workspaceNotFound(workspaceId: WorkspaceId): RemoteError<'workspace/not-found'> {
  return new RemoteError(
    'workspace/not-found',
    `Workspace "${workspaceId}" not found`,
    { workspaceId },
  )
}
