/**
 * Host directory-picking Remote owner: capability gating, cancellation, and the
 * stable wire failure vocabulary over the `ctx.directoryPicker` seam.
 */

import { Context } from '@deepseek-ai/cordis'
import { mkdir, realpath } from 'node:fs/promises'
import { isAbsolute, relative, sep, win32 } from 'node:path'
import z from '@deepseek-ai/schemastery'
import { errorMessage } from '@deepseek-ai/dsh-error'
import { DirectoryPickerError } from '@deepseek-ai/dsh-host-directory-picker'
import type {
  DirectoryPickerCapabilities, DirectoryPickerErrorCode,
} from '@deepseek-ai/dsh-host-directory-picker'
// The seam owns the listing declaration; the generator requires the reference
// site to name that package rather than this package's re-export of it.
import type { DirectoryListing } from '@deepseek-ai/dsh-host-directory-picker/types'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { RemoteErrorCode } from '@deepseek-ai/dsh-typert-protocol'
import { z as zod } from 'zod'
import { userWorkspacePaths } from './user-workspace-paths.ts'
import { workspaceCallerScope } from './caller-scope.ts'

/** Directory policy shared with Workspace first-use initialization. */
interface Config {
  /** Override the system Documents directory with a fully qualified path. */
  documentsDirectory?: string
  /** Maximum duration of the operating system's Documents lookup. */
  documentsLookupTimeoutMs?: number
}

/** Directory policy after schema defaults have been applied. */
type ResolvedConfig = Config & { documentsLookupTimeoutMs: number }

const createDirectoryRequestSchema = zod.object({
  path: zod.string(),
  name: zod.string(),
}).refine(
  request => request.name.trim() !== '' && request.name !== '.' && request.name !== '..'
    && !/[/\\]/.test(request.name),
  { message: 'host.createDirectory requires a single non-blank path segment name' },
)

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Host directory-picking Remote namespace owner. */
    directoryPickerController: DirectoryPickerController
  }
}

/**
 * Host service backing the generated `ctx.remote.directoryPicker` namespace. The
 * seam it exports is abstract and therefore never a Loader entry of its own, so
 * this controller carries the wire verbs: one composed backend serves either the
 * native chooser or the browse primitives, and a verb the composition cannot
 * serve is refused rather than approximated.
 */
export class DirectoryPickerController extends TypertRemoteService {
  static inject = ['directoryPicker']

  static Config: z<Config, ResolvedConfig> = z.object({
    documentsDirectory: z.string(),
    documentsLookupTimeoutMs: z.natural().min(1).default(10_000),
  })

  private readonly config: ResolvedConfig

  /**
   * @param ctx - Host context carrying the composed directory-picking backend.
   * @param config - Workspace directory policy.
   */
  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'directoryPickerController', { namespace: 'directoryPicker' })
    this.config = DirectoryPickerController.Config(config)
  }

  /**
   * Open the host's OS chooser for a Remote caller.
   * @param signal - caller lifetime; abort terminates the chooser.
   * @returns the chosen absolute path, or null when the operator cancels.
   */
  @Remote('pick')
  async pick(signal: AbortSignal): Promise<string | null> {
    const capability = this.requireCapability('native', 'pick')
    try {
      return await capability.pick(signal)
    } catch (error: unknown) {
      throw cancellableFailure(error, signal, 'directory picker was aborted', 'directory picker failed')
    }
  }

  /**
   * List one directory level for a Remote caller's in-app browser.
   * @param path - absolute directory to list; absent selects the Host home for the owner or the active tenant root
   *   for a verified Uouo Work user.
   * @param signal - caller lifetime; abort stops the backend's scan instead of
   *   letting it outlive a disconnected caller.
   * @returns the level's listing; a verified Uouo Work user's ancestry starts at that account's active tenant root.
   */
  @Remote('list')
  async list(path: string | undefined, signal: AbortSignal): Promise<DirectoryListing> {
    const capability = this.requireCapability('browse', 'list')
    try {
      const scope = workspaceCallerScope(this.ctx)
      if (scope.kind !== 'uouowork-user') return await capability.list(path, signal)
      const root = await this.userRoot(scope.userId, scope.tenantId, scope.origin, AbortSignal.any([
        signal, AbortSignal.timeout(this.config.documentsLookupTimeoutMs),
      ]))
      const target = await this.userDirectory(path ?? root, root, 'list')
      const listing = await capability.list(target, signal)
      return this.confineListing(listing, root)
    } catch (error: unknown) {
      if (error instanceof RemoteError) throw error
      throw cancellableFailure(error, signal, 'directory listing was aborted')
    }
  }

  /**
   * Create one child directory for a Remote caller's in-app browser.
   * @param path - absolute existing parent directory; a verified Uouo Work user must name a directory below their active tenant root.
   * @param name - single non-blank path segment.
   * @returns the created directory's absolute path, below the active tenant root for a verified Uouo Work user.
   */
  @Remote('createDirectory')
  async createDirectory(path: string, name: string): Promise<string> {
    const request = createDirectoryRequestSchema.safeParse({ path, name })
    if (!request.success) {
      throw new RemoteError(
        'gateway/bad-request',
        'invalid payload for host.createDirectory',
        { issues: request.error.issues },
      )
    }
    const capability = this.requireCapability('browse', 'createDirectory')
    try {
      const scope = workspaceCallerScope(this.ctx)
      if (scope.kind !== 'uouowork-user') {
        return await capability.createDirectory(request.data.path, request.data.name)
      }
      const root = await this.userRoot(
        scope.userId, scope.tenantId, scope.origin, AbortSignal.timeout(this.config.documentsLookupTimeoutMs),
      )
      const parent = await this.userDirectory(request.data.path, root, 'createDirectory')
      const created = await capability.createDirectory(parent, request.data.name)
      return await this.userDirectory(created, root, 'createDirectory')
    } catch (error: unknown) {
      if (error instanceof RemoteError) throw error
      throw browseFailure(error)
    }
  }

  /** Create the user's active tenant root and return its canonical path. */
  private async userRoot(userId: string, tenantId: string, origin: string, signal: AbortSignal): Promise<string> {
    const { root } = await userWorkspacePaths(this.config.documentsDirectory, userId, tenantId, origin, signal)
    await mkdir(root, { recursive: true })
    return await realpath(root)
  }

  /** Resolve an existing path and reject every path outside the caller's tenant root. */
  private async userDirectory(path: string, root: string, operation: 'list' | 'createDirectory'): Promise<string> {
    const fullyQualified = process.platform === 'win32'
      ? win32.isAbsolute(path) && /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/]+[\\/]+[^\\/]+)/.test(path)
      : isAbsolute(path)
    if (!fullyQualified) throw scopedDirectoryFailure(path, operation)
    let target: string
    try {
      target = await realpath(path)
    } catch (error: unknown) {
      if (error instanceof RemoteError) throw error
      throw scopedDirectoryFailure(path, operation, error)
    }
    const distance = relative(root, target)
    if (distance === '..' || distance.startsWith(`..${sep}`) || isAbsolute(distance)) {
      throw scopedDirectoryFailure(path, operation)
    }
    return target
  }

  /** Hide host ancestors from the user's breadcrumb list and root Home there. */
  private confineListing(listing: DirectoryListing, root: string): DirectoryListing {
    const rootIndex = listing.crumbs.findIndex(crumb => crumb.path === root)
    if (rootIndex === -1) throw scopedDirectoryFailure(listing.path, 'list')
    return { ...listing, home: root, crumbs: listing.crumbs.slice(rootIndex) }
  }

  /** Resolve the capability one wire verb needs, or refuse with the kind this backend serves. */
  private requireCapability<Kind extends keyof DirectoryPickerCapabilities>(
    kind: Kind,
    method: string,
  ): DirectoryPickerCapabilities[Kind] {
    const capability = this.ctx.directoryPicker.capability()
    if (capability.kind !== kind) {
      throw new RemoteError(
        'directory-picker/unavailable',
        `directoryPicker.${method} needs the ${kind} capability; the composed picker serves "${capability.kind}"`,
        { capability: capability.kind },
      )
    }
    return capability as DirectoryPickerCapabilities[Kind]
  }
}

/** Expected refusal when a user path is outside their Workspace account folder. */
function scopedDirectoryFailure(
  path: string,
  operation: 'list' | 'createDirectory',
  cause?: unknown,
): RemoteError {
  const code = operation === 'list' ? 'directory-picker/unreadable' : 'directory-picker/create-failed'
  const message = cause === undefined
    ? 'directory is outside or unavailable in this account workspace folder'
    : `directory is outside or unavailable in this account workspace folder: ${errorMessage(cause)}`
  return new RemoteError(code, message, { path }, cause === undefined ? undefined : { cause })
}

/**
 * Wire code answered for each seam browse failure. The seam's closed codes are
 * its own local vocabulary, so this controller owns the projection onto the
 * `directory-picker/*` codes a Remote caller discriminates on.
 */
const BROWSE_FAILURE_CODES = {
  'directory-unreadable': 'directory-picker/unreadable',
  'directory-exists': 'directory-picker/exists',
  'directory-create-failed': 'directory-picker/create-failed',
} as const satisfies Record<DirectoryPickerErrorCode, RemoteErrorCode>

/**
 * Classify a browse-primitive rejection: the seam's own closed codes carry the
 * path they are about, and anything else stays an infrastructure failure.
 * @param error - the primitive's rejection.
 * @returns the failure to throw across the Remote boundary.
 */
function browseFailure(error: unknown): RemoteError {
  if (error instanceof DirectoryPickerError) {
    return new RemoteError(
      BROWSE_FAILURE_CODES[error.code],
      error.message,
      { path: error.path },
      { cause: error },
    )
  }
  return new RemoteError('gateway/internal', errorMessage(error), {}, { cause: error })
}

/**
 * Classify a cancellable primitive's rejection. An abort is the caller's own
 * timeout or disconnect, not a backend failure, so it answers `gateway/cancelled`
 * before the business classification runs.
 * @param error - the primitive's rejection.
 * @param signal - the caller lifetime the primitive ran under.
 * @param cancelled - operator-facing text for the abort outcome.
 * @param failed - prefix for a non-seam failure, when the verb has no closed codes.
 * @returns the failure to throw across the Remote boundary.
 */
function cancellableFailure(
  error: unknown,
  signal: AbortSignal,
  cancelled: string,
  failed?: string,
): RemoteError {
  if (signal.aborted) return new RemoteError('gateway/cancelled', cancelled, {}, { cause: error })
  if (failed === undefined) return browseFailure(error)
  return new RemoteError('gateway/internal', `${failed}: ${errorMessage(error)}`, {}, { cause: error })
}
