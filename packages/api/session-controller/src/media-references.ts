/**
 * Authenticated GET/HEAD /api/file reads bounded file responses through
 * the composed filesystem provider. The connection service authenticates requests
 * before this handler; Host-owner requests use the configured filesystem policy,
 * while Uouo Work users are limited to paths inside their owned Workspaces. A
 * request without the current `v` version is redirected, uncached, to the
 * versioned URL, whose response is cacheable indefinitely.
 * @module @deepseek-ai/dsh-api-session-controller/media-references
 */

import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-attachment'
import type {} from '@deepseek-ai/dsh-workspace'
import { FsError, type FileSystem, type FsTarget } from '@deepseek-ai/dsh-fs'
import mime from 'mime-types'

const BASE_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  // HTML and SVG files may be opened directly on the authenticated API origin.
  'Content-Security-Policy': "sandbox; default-src 'none'",
}
const NO_STORE = { ...BASE_HEADERS, 'Cache-Control': 'private, no-store' }
// A versioned URL names one file version, so its response never changes.
const VERSIONED = { ...BASE_HEADERS, 'Cache-Control': 'private, max-age=31536000, immutable' }

async function serveFile(
  request: Request,
  fs: FileSystem,
  maxBytes: number,
  workspacePaths: readonly string[] | undefined,
): Promise<Response> {
  const fail = (status: number, text: string): Response =>
    new Response(request.method === 'HEAD' ? null : text, { status, headers: NO_STORE })
  const params = new URL(request.url).searchParams
  const path = params.get('path')
  if (path === null || path.length === 0) return fail(400, 'missing path')
  if (path.includes('\0') || !isAbsolute(path)) return fail(400, 'absolute path required')
  try {
    const target = await fs.resolve(path, { signal: request.signal })
    if (workspacePaths !== undefined && !(await isInsideWorkspace(fs, target, workspacePaths, request.signal))) {
      return fail(403, 'forbidden')
    }
    const info = await fs.stat(target, request.signal)
    if (info === undefined) return fail(404, 'not found')
    if (info.type !== 'file') return fail(403, 'not a regular file')
    if (info.size !== undefined && info.size > maxBytes) return fail(413, 'file exceeds byte limit')
    if (params.get('v') !== info.version) {
      // Relative to the request URL, so deployment prefixes and the Desktop scheme are kept.
      const location = `?${new URLSearchParams({ path, v: info.version }).toString()}`
      return new Response(null, { status: 302, headers: { ...NO_STORE, Location: location } })
    }
    const headers: Record<string, string> = {
      ...VERSIONED,
      'Content-Type': mime.lookup(target.displayPath) || 'application/octet-stream',
    }
    if (request.method === 'HEAD') {
      if (info.size !== undefined) headers['Content-Length'] = String(info.size)
      return new Response(null, { headers })
    }
    const bytes = await fs.readBytes(target, request.signal, maxBytes)
    headers['Content-Length'] = String(bytes.byteLength)
    return new Response(bytes.slice(), { headers })
  } catch (error: unknown) {
    if (!(error instanceof FsError)) throw error
    const statuses: Partial<Record<FsError['code'], number>> = {
      FS_NOT_FOUND: 404,
      FS_NOT_REGULAR_FILE: 403,
      FS_PERMISSION_DENIED: 403,
      FS_SANDBOX_DENIED: 403,
      FS_TOO_LARGE: 413,
      FS_ABORTED: 499,
    }
    return fail(statuses[error.code] ?? 500, error.code)
  }
}

/** Resolve canonical workspace roots in the same filesystem provider as the requested file. */
async function isInsideWorkspace(
  fs: FileSystem,
  target: FsTarget,
  workspacePaths: readonly string[],
  signal: AbortSignal,
): Promise<boolean> {
  for (const path of workspacePaths) {
    const root = await fs.resolve(path, { signal })
    if (fs.contains(root, target)) return true
  }
  return false
}

/**
 * File-display contribution. The connection service supplies authentication;
 * `ctx.fs` supplies the execution world's paths, reads, and access policy.
 */
export const SessionMediaReferences = {
  inject: ['connection', 'fs', 'attachments', 'workspaceRegistry'],
  apply(ctx: Context): void {
    const maxBytes = ctx.attachments.imageLimits.maxImageBytes
    ctx.effect(() => ctx.connection.fetch.register({
      path: '/api/file',
      methods: ['GET', 'HEAD'],
      requestBody: 'buffered',
      authorize: (_request, peer) => {
        const kind: unknown = Reflect.get(peer.principal, 'kind')
        return kind === 'uouowork-user'
      },
      fetch: (request, peer) => {
        const principal = peer?.principal
        const kind: unknown = principal === undefined ? undefined : Reflect.get(principal, 'kind')
        if (principal === undefined || kind === 'owner') {
          return serveFile(request, ctx.fs, maxBytes, undefined)
        }
        if (kind !== 'uouowork-user') {
          return Promise.resolve(new Response('forbidden', { status: 403 }))
        }
        const userId: unknown = Reflect.get(principal, 'userId')
        if (typeof userId !== 'string' || userId.length === 0) {
          return Promise.resolve(new Response('forbidden', { status: 403 }))
        }
        const tenant = activeTenantForUser(ctx, userId)
        if (tenant === undefined) return Promise.resolve(new Response('forbidden', { status: 403 }))
        const paths = ctx.workspaceRegistry.list()
          .filter(workspace => workspace.ownerUserId === userId
            && workspace.ownerTenantId === tenant.tenantId && workspace.ownerOrigin === tenant.origin)
          .map(workspace => workspace.path)
        return serveFile(request, ctx.fs, maxBytes, paths)
      },
    }), 'session-controller: /api/file')
  },
}

/** Account-owned tenant lookup shared with Workspace authorization. */
interface ActiveTenantProvider {
  /** @param userId - authenticated user identifier from the Peer principal. @returns active tenant and origin. */
  activeTenantForUser(userId: string): { readonly tenantId: string; readonly origin: string } | undefined
}

function activeTenantForUser(ctx: Context, userId: string): { readonly tenantId: string; readonly origin: string } | undefined {
  const account: unknown = ctx.get('uouoAccount')
  return isActiveTenantProvider(account) ? account.activeTenantForUser(userId) : undefined
}

function isActiveTenantProvider(value: unknown): value is ActiveTenantProvider {
  return typeof value === 'object' && value !== null
    && typeof Reflect.get(value, 'activeTenantForUser') === 'function'
}
