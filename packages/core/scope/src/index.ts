/**
 * Scoped-context primitive: mint a Cordis context that tags registrations with
 * an opaque identity and build routing-only event carriers for that identity.
 *
 * @module @deepseek-ai/dsh-scope
 */

import type { Context, Fiber } from '@deepseek-ai/cordis'
import { Context as CordisContext } from '@deepseek-ai/cordis'

export { AnonymousEntries, NamedEntries, ScopedLayers } from './store.ts'
export type { ScopeLayer } from './store.ts'

/** An opaque, identity-compared scope key. */
export type ScopeKey = object

/** Context tag written by {@link createScope}. */
const kScope = Symbol('dsh.scope')

declare const ScopedBrand: unique symbol

/**
 * A routing-only event receiver built by {@link scopeTarget}. The type
 * parameter records the subject type for dispatch checking; the carrier does
 * not expose the subject's properties. Event payloads carry the real subject.
 */
export type Scoped<T extends object> = object & { readonly [ScopedBrand]: T }

/** The key associated with each carrier. Presence distinguishes an unkeyed carrier from a non-carrier. */
const carrierKeys = new WeakMap<object, ScopeKey | undefined>()

/**
 * The enclosing scope of each key. One relation powers both directions of
 * scope nesting: registration views inherit DOWN the chain (a child scope
 * sees its ancestors' layers — {@link ScopedLayers}), and event admission
 * extends UP it (a listener tagged with an ancestor receives events dispatched
 * to a descendant key — {@link scopeTarget}).
 */
const scopeParents = new WeakMap<ScopeKey, ScopeKey>()

/** The privileged handle to move one scope key's parent link. */
export interface ScopeParentBinding {
  /**
   * Re-link the bound key to a different parent, with the same cycle check as
   * the bind. Valid only while nothing produced under the old parent is
   * retained — the blank-session recompose contract, which the holder upholds
   * because this relation cannot see what a session logged.
   * @param parent - the new enclosing scope key.
   */
  rebind(parent: ScopeKey): void
}

/** Cycle-checked write shared by the bind and every rebind. */
function linkScopeParent(key: ScopeKey, parent: ScopeKey): void {
  for (let cursor: ScopeKey | undefined = parent; cursor !== undefined; cursor = scopeParents.get(cursor)) {
    if (cursor === key) throw new Error('dsh-scope: scope parent link would form a cycle')
  }
  scopeParents.set(key, parent)
}

/**
 * Bind `parent` as `key`'s enclosing scope, once.
 *
 * A key that already has a parent throws: there is no open re-link path, so a
 * scope's ancestry cannot be moved by anyone but the original binder, who
 * alone receives the {@link ScopeParentBinding}. A link that would close a
 * cycle is rejected, because every chain consumer walks parents to the root.
 * @param key - the child scope key.
 * @param parent - its enclosing scope key.
 * @returns the binding that alone may re-link this key.
 */
export function bindScopeParent(key: ScopeKey, parent: ScopeKey): ScopeParentBinding {
  if (scopeParents.has(key)) {
    throw new Error('dsh-scope: scope key is already bound to a parent; re-linking requires the binding returned by the original bind')
  }
  linkScopeParent(key, parent)
  return {
    rebind(next: ScopeKey): void {
      linkScopeParent(key, next)
    },
  }
}

/**
 * Read one key's enclosing scope.
 * @param key - the scope key to inspect.
 * @returns its parent key, or `undefined` for a root scope.
 */
export function scopeParentOf(key: ScopeKey): ScopeKey | undefined {
  return scopeParents.get(key)
}

/**
 * The chain from a key to its root ancestor.
 * @param key - the starting key, or `undefined` for the empty chain.
 * @returns keys nearest-first: `[key, parent, grandparent, …]`.
 */
export function scopeChainOf(key: ScopeKey | undefined): ScopeKey[] {
  const chain: ScopeKey[] = []
  for (let cursor = key; cursor !== undefined; cursor = scopeParents.get(cursor)) chain.push(cursor)
  return chain
}

/** A minted registration scope and its quiescent disposal boundaries. */
export interface Scope {
  /** Context through which scope-owned registrations are made. */
  ctx: Context
  /** Exact Cordis disposer, used when nesting this scope in an ordered composite effect. */
  rawDispose: () => Promise<void> | void
  /** Dispose every scope-owned registration; racing calls await the same completion. */
  dispose(): Promise<void>
}

/** Follow a Cordis fiber through asynchronous teardown even if its raw disposer was already claimed. */
async function quiesceFiber(fiber: Fiber): Promise<void> {
  await Promise.resolve(fiber.dispose())
  while (fiber.inertia !== undefined) await fiber.inertia
}

/** Shared no-op plugin used as the backing scope fiber. */
function scope(): void {}

/** Options accepted by {@link createScope}. */
export interface CreateScopeOptions {
  /** Enclosing scope bound via {@link bindScopeParent} before the scope is usable; the binding stays internal. */
  parent?: ScopeKey
}

/**
 * Mint a scope under `ctx`. The scoped context inherits the minting plugin's
 * dependency API and owns every registration made through it.
 * @param ctx - active context whose dependency API the scope inherits.
 * @param key - opaque identity used for listener routing.
 * @param options - optional scope-chain placement.
 * @returns the scoped context and exact/shared disposal boundaries.
 */
export function createScope(ctx: Context, key: ScopeKey, options?: CreateScopeOptions): Scope {
  if (options?.parent !== undefined) bindScopeParent(key, options.parent)
  const fiber = ctx.plugin(scope)
  const scoped: Context = fiber.ctx.extend({ [kScope]: key })
  let disposing: Promise<void> | undefined
  return {
    ctx: scoped,
    rawDispose: fiber.dispose,
    dispose: () => (disposing ??= quiesceFiber(fiber)),
  }
}

/**
 * Read the nearest scope tag inherited by a context.
 * @param ctx - context to inspect.
 * @returns its scope key, or `undefined` for an unscoped context.
 */
export function scopeOf(ctx: Context): ScopeKey | undefined {
  return (ctx as Context & { [kScope]?: ScopeKey })[kScope]
}

/** Loader row identity that owns a contribution registered through a plugin context. */
export interface ContributionOrigin {
  /** The row id the owning Loader entry was configured with, when any. */
  readonly id?: string
  /** The module specifier the owning Loader entry names, when any. */
  readonly name?: string
  /** Whether the owning entry belongs to the Host root Loader tree; false for an agent-preset mount. */
  readonly root?: boolean
}

/** Service that decides whether a contribution is visible to one viewing scope. */
export interface ContributionGate {
  /**
   * @param scope - viewing scope (an Agent, Session, or Session identity).
   * @param origin - owning Loader row of the registered contribution.
   * @returns whether the scope's account-and-tenant policy enables that contribution.
   */
  contributionAllowed(scope: unknown, origin: ContributionOrigin): boolean
}

/** Structural view of the Loader entry Cordis attaches to a plugin fiber. */
interface FiberLoaderEntry {
  readonly options?: { readonly id?: unknown; readonly name?: unknown }
}

function fiberLoaderEntryOf(fiber: Fiber): FiberLoaderEntry | undefined {
  return (fiber as unknown as { entry?: FiberLoaderEntry }).entry
}

/** Whether `entry` is listed by the Host root Loader tree. */
function rootEntryOf(ctx: Context, entry: object): boolean | undefined {
  try {
    const loader = (ctx as unknown as { get?: (name: string) => unknown }).get?.('loader') as
      { entries?: () => Iterable<unknown> } | undefined
    if (typeof loader?.entries !== 'function') return undefined
    for (const candidate of loader.entries()) {
      if (candidate === entry) return true
    }
    return false
  } catch (_error) {
    return undefined
  }
}

/**
 * Resolve the Loader row that owns the plugin context making a registration. The nearest enclosing entry with an id
 * or module name identifies the plugin; scoped child contexts and injected contexts keep their owning row in the fiber
 * chain. Contributions made outside any Loader entry return `undefined` and remain unattributed.
 * @param ctx - registering context.
 * @returns the owning row identity, or `undefined` when no enclosing entry names one.
 */
export function contributionOriginOf(ctx: Context): ContributionOrigin | undefined {
  let fiber: Fiber | undefined
  try { fiber = ctx.fiber } catch (_error) { fiber = undefined }
  while (fiber !== undefined) {
    const entry = fiberLoaderEntryOf(fiber)
    const options = entry?.options
    if (entry !== undefined && options !== undefined) {
      const id = typeof options.id === 'string' && options.id.length > 0 ? options.id : undefined
      const name = typeof options.name === 'string' && options.name.length > 0 ? options.name : undefined
      if (id !== undefined || name !== undefined) {
        const root = rootEntryOf(ctx, entry)
        return {
          ...id === undefined ? {} : { id },
          ...name === undefined ? {} : { name },
          ...root === undefined ? {} : { root },
        }
      }
    }
    const parent = fiber.parent?.fiber
    if (parent === undefined || parent === fiber) break
    fiber = parent
  }
  return undefined
}

/**
 * Resolve the optional plugin-manager contribution gate visible from `ctx`.
 * @param ctx - context used for the service lookup.
 * @returns the gate, or `undefined` when no plugin manager is composed.
 */
export function contributionGateOf(ctx: Context): ContributionGate | undefined {
  try {
    const service = (ctx as unknown as { get?: (name: string) => unknown }).get?.('pluginManager') as
      Partial<ContributionGate> | undefined
    return typeof service?.contributionAllowed === 'function' ? service as ContributionGate : undefined
  } catch (_error) {
    return undefined
  }
}

/**
 * Whether a registered contribution is visible to `scope`. Unattributed contributions, unscoped reads, compositions
 * without a plugin manager, and gate failures stay visible.
 * @param gate - resolved gate from {@link contributionGateOf}, when the caller caches it.
 * @param scope - viewing scope, or `undefined` for the unscoped view.
 * @param origin - owning Loader row of the contribution.
 * @returns whether the contribution participates in this view.
 */
export function contributionVisible(gate: ContributionGate | undefined, scope: unknown, origin: ContributionOrigin | undefined): boolean {
  if (origin === undefined || scope === undefined || gate === undefined) return true
  try {
    return gate.contributionAllowed(scope, origin) !== false
  } catch (_error) {
    return true
  }
}

/**
 * Build an opaque receiver that preserves the base filter, admits untagged
 * listeners globally, and admits tagged listeners for a matching key or any
 * of its ancestors ({@link bindScopeParent}): a listener owned by an enclosing
 * scope receives every descendant scope's events, which is what lets one
 * standing composition observe each of the agents composed under it. A tag
 * BELOW the dispatch key stays excluded — events flow up the chain, never
 * down.
 * @param base - subject or service whose existing Cordis filter is preserved.
 * @param key - routed scope identity, or `undefined` for an unscoped subject.
 * @returns a carrier whose subject remains available only through event arguments.
 */
export function scopeTarget<T extends object>(base: T, key: ScopeKey | undefined): Scoped<T> {
  const baseFilter = (base as { [CordisContext.filter]?: (ctx: Context) => boolean })[CordisContext.filter]
  const carrier = {
    [CordisContext.filter](ctx: Context): boolean {
      if (baseFilter !== undefined && !baseFilter.call(base, ctx)) return false
      const tag = scopeOf(ctx)
      if (tag === undefined) return true
      for (let cursor = key; cursor !== undefined; cursor = scopeParents.get(cursor)) {
        if (cursor === tag) return true
      }
      return false
    },
  }
  carrierKeys.set(carrier, key)
  return carrier as unknown as Scoped<T>
}

/**
 * Test whether a value is a scope carrier.
 * @param value - dispatch receiver to inspect.
 * @returns whether {@link scopeTarget} created it.
 */
export function isScopeCarrier(value: unknown): value is Scoped<object> {
  return typeof value === 'object' && value !== null && carrierKeys.has(value)
}

/**
 * Read a carrier's routing key.
 * @param value - dispatch receiver to inspect.
 * @returns the carrier key, or `undefined` for an unkeyed/non-carrier value.
 */
export function carrierKeyOf(value: unknown): ScopeKey | undefined {
  if (!isScopeCarrier(value)) return undefined
  return carrierKeys.get(value)
}
