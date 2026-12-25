/** Operations available to the isolated native welcome renderer. */

import type {
  UouoAccountSnapshot,
  UouoHostConnectionId,
  UouoHostDirectory,
  UouoLoginAttemptId,
} from '@deepseek-ai/dsh-uouowork-account/types'
import type { ProductEventMap } from '@deepseek-ai/dsh-client-product-analytics/types'
import type { DesktopLocale } from './locale.ts'

/** Private native welcome channels, installed only while its window exists. */
export const WELCOME_IPC = {
  saveApiKey: 'dsh-welcome:save-api-key',
  analytics: 'dsh-welcome:analytics',
  analyticsEnabled: 'dsh-welcome:analytics-enabled',
  skip: 'dsh-welcome:skip',
  start: 'dsh-welcome:start',
  cancel: 'dsh-welcome:cancel',
  copyLink: 'dsh-welcome:copy-link',
  state: 'dsh-welcome:state',
  takeNotice: 'dsh-welcome:take-notice',
  getAccountState: 'dsh-welcome:get-account-state',
  getHostDirectory: 'dsh-welcome:get-host-directory',
  getLocalAgentTarget: 'dsh-welcome:get-local-agent-target',
  openLocalAgent: 'dsh-welcome:open-local-agent',
  openCloudAgent: 'dsh-welcome:open-cloud-agent',
  openAgentHost: 'dsh-welcome:open-agent-host',
} as const

/** Credential writes return a safe outcome without exposing Host diagnostics. */
export type WelcomeSaveResult = { readonly ok: true } | { readonly ok: false }

/** One-time notification retained by the main process until Welcome receives it. */
export type WelcomeNotice = 'session-expired'

/** Local Desktop Agent selection and the shared Host selection observed when it was made. */
export interface WelcomeLocalAgentTarget {
  readonly enabled: boolean
  readonly activeHostId: UouoHostConnectionId | null
}

type WelcomeEventName = 'auth_page_view' | 'auth_page_click' | 'api_key_save_click'

/** Host-owned operations used by the welcome window. */
export interface WelcomeOperations {
  /** @param eventName - allowed welcome event. @param attributes - approved fields without credentials. */
  analytics?<K extends WelcomeEventName>(eventName: K, attributes: ProductEventMap[K]): Promise<void>
  /** @returns the Host's current effective collection policy. */
  analyticsEnabled(): Promise<boolean>
  /** @returns the pending notification, clearing it before another renderer can receive it. */
  takeNotice(): Promise<WelcomeNotice | undefined>
  /** @returns current safe account state after opening the Host-owned authorization window. */
  startSignIn(): Promise<UouoAccountSnapshot>
  /** @returns current identity and active tenant without account credentials. */
  getAccountState(): Promise<UouoAccountSnapshot>
  /** @returns registered cloud and desktop Hosts for the signed-in tenant. */
  getHostDirectory(): Promise<UouoHostDirectory>
  /** @returns this Desktop's local Agent selection and the account Host selection it observed. */
  getLocalAgentTarget(): Promise<WelcomeLocalAgentTarget>
  /** @returns completion after this Desktop's Agent opens, signing in first when signed out. */
  openLocalAgent(): Promise<void>
  /** @returns completion after the tenant's cloud Agent opens, signing in first when signed out. */
  openCloudAgent(): Promise<void>
  /**
   * @param hostId - registered Agent Host to select and open.
   * @returns completion after this Host opens, signing in first when signed out.
   */
  openAgentHost(hostId: UouoHostConnectionId): Promise<void>
  /** @param id - attempt to cancel. @returns the settled Uouo Work state. */
  cancelSignIn(id: UouoLoginAttemptId): Promise<UouoAccountSnapshot>
  /** @param id - current waiting attempt whose authorization URL is copied to the system clipboard. */
  copySignInLink(id: UouoLoginAttemptId): Promise<void>

  /**
   * Store the official provider's key before entering the workspace.
   * @param value - validated, trimmed API key.
   * @returns whether the write completed, without private error details.
   */
  saveApiKey(value: string): Promise<WelcomeSaveResult>
  /**
   * Continue without saving an API key and return to the Agent target selector.
   * @returns completion after onboarding is dismissed.
   */
  skip(): Promise<void>
}

/** The renderer receives localized copy, login operations, and safe account snapshots. */
export type WelcomeApi = DesktopLocale & WelcomeOperations & {
  /** @param listener - safe Uouo Work snapshot recipient. @returns subscription disposer. */
  onAccountState(listener: (state: UouoAccountSnapshot) => void): () => void
}

/** Authentication facts supplied at cold start or after a completed sign-out. */
export interface WelcomeAuthentication {
  readonly loggedIn: boolean
  readonly hasApiKey: boolean
}

/**
 * Decide whether a startup or sign-out requires the Uouo Work sign-in entry.
 * @param authentication - current account and independently stored API-key facts.
 * @returns true while the unified Uouo Work account is signed out.
 */
export function needsWelcome(authentication: WelcomeAuthentication): boolean {
  return !authentication.loggedIn
}
