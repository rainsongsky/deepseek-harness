/** Durable per-account plugin and bundle enablement layered over the profile baseline. */

import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** One plugin entry's scoped enablement override. */
export interface PluginToggleState {
  moduleName: string
  enabled: boolean
}

/** Plugin and bundle enablement overrides for one account-and-tenant scope. */
export interface PluginScopeState {
  plugins: Record<string, PluginToggleState>
  bundles: Record<string, boolean>
  /** Bundle names uninstalled in this scope, mapped to the row ids hidden with them. */
  removedBundles: Record<string, string[]>
}

/** Profile baseline and per-account overrides for plugin enablement. */
export interface PluginScopeStore {
  version: 1
  baseline: PluginScopeState
  scopes: Record<string, PluginScopeState>
}

/** Account identity used to key plugin enablement. */
export interface PluginScopeOwner {
  readonly userId: string
  readonly tenantId: string | null
  readonly origin: string
}

const FILE_NAME = 'plugin-scopes.json'

/**
 * Canonical account-and-tenant key shared with scoped settings and account access resources.
 * @param owner - Signed-in Uouo Work account and active tenant.
 * @returns JSON-encoded origin, tenant, and user identity.
 */
export function pluginScopeKey(owner: PluginScopeOwner): string {
  return JSON.stringify([owner.origin, owner.tenantId, owner.userId])
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseState(raw: unknown): PluginScopeState | undefined {
  if (!isRecord(raw) || !isRecord(raw.plugins) || !isRecord(raw.bundles)) return undefined
  const plugins: Record<string, PluginToggleState> = {}
  for (const [id, value] of Object.entries(raw.plugins)) {
    if (!isRecord(value) || typeof value.moduleName !== 'string' || typeof value.enabled !== 'boolean') return undefined
    plugins[id] = { moduleName: value.moduleName, enabled: value.enabled }
  }
  const bundles: Record<string, boolean> = {}
  for (const [name, enabled] of Object.entries(raw.bundles)) {
    if (typeof enabled !== 'boolean') return undefined
    bundles[name] = enabled
  }
  const removedBundles: Record<string, string[]> = {}
  if (raw.removedBundles !== undefined) {
    if (!isRecord(raw.removedBundles)) return undefined
    for (const [name, rowIds] of Object.entries(raw.removedBundles)) {
      if (!Array.isArray(rowIds) || !rowIds.every(rowId => typeof rowId === 'string')) return undefined
      removedBundles[name] = [...rowIds]
    }
  }
  return { plugins, bundles, removedBundles }
}

/**
 * Read persisted plugin enablement overrides.
 * @param dir - Profile directory holding `plugin-scopes.json`.
 * @returns Parsed store, or undefined when absent or malformed.
 */
export function readPluginScopeStore(dir: string): PluginScopeStore | undefined {
  const path = join(dir, FILE_NAME)
  if (!existsSync(path)) return undefined
  try {
    const raw: unknown = JSON.parse(readFileSync(path, 'utf8'))
    if (!isRecord(raw) || raw.version !== 1 || !isRecord(raw.scopes)) return undefined
    const baseline = parseState(raw.baseline)
    if (baseline === undefined) return undefined
    const scopes: Record<string, PluginScopeState> = {}
    for (const [key, value] of Object.entries(raw.scopes)) {
      const state = parseState(value)
      if (state === undefined) return undefined
      scopes[key] = state
    }
    return { version: 1, baseline, scopes }
  } catch (error: unknown) {
    // A malformed or unreadable override file falls back to the profile baseline.
    void error
    return undefined
  }
}

/**
 * Persist plugin enablement overrides atomically with owner-only permissions.
 * @param dir - Profile directory holding `plugin-scopes.json`.
 * @param store - Store to serialize.
 */
export function writePluginScopeStore(dir: string, store: PluginScopeStore): void {
  const path = join(dir, FILE_NAME)
  const temp = `${path}.${process.pid}.tmp`
  writeFileSync(temp, `${JSON.stringify(store, null, 2)}\n`, { mode: 0o600 })
  renameSync(temp, path)
}

/**
 * Create an empty state for one scope.
 * @returns Fresh empty plugin and bundle override maps.
 */
export function emptyPluginScopeState(): PluginScopeState {
  return { plugins: {}, bundles: {}, removedBundles: {} }
}
