/** Browser login invitations and deployment availability. */
import type { Branded } from '@deepseek-ai/dsh-brand'

export type * from './pairing-types.ts'

/** Identifier used to inspect or cancel an invitation; it cannot authorize login. */
export type RemoteLoginId = Branded<'remote-login-id'>

/** Deployment prerequisite preventing QR login. */
export type RemoteConnectionUnavailable = 'unreachable-host' | 'untrusted-host'

/** State of the invitation requested by the settings panel. */
export type RemoteLoginState = 'none' | 'pending' | 'used' | 'expired' | 'cancelled' | 'replaced'

/** Settings projection; it never contains an invitation's secret. */
export interface RemoteConnectionStatus {
  /** Clean advertised application URL. */
  readonly url: string
  /** Whether the advertised URL is reachable and trusted for QR login. */
  readonly availability: 'available' | RemoteConnectionUnavailable
  /** Whether the owner may request a login link from the Host's optional Token provider for this address. */
  readonly loginUrlAllowed: boolean
  /** State of the requested invitation, or none when no identifier was supplied. */
  readonly ticket: RemoteLoginState
  /** Interval between settings-panel status reads, in milliseconds. */
  readonly pollIntervalMs: number
}

/** One short-lived bearer invitation, returned only when created. */
export interface RemoteLoginTicket {
  /** Non-secret identifier for status reads and cancellation. */
  readonly id: RemoteLoginId
  /** Login page URL with the one-use credential in its fragment. */
  readonly url: string
  /** Lifetime in milliseconds, for browser countdowns independent of Host clock offset. */
  readonly lifetimeMs: number
}

/** One Host-owned federated login choice shown before browser Client plugins load. */
export interface BrowserLoginProvider {
  /** Stable provider id; only one active provider may use an id. */
  readonly id: string
  /** Same-origin route that begins this provider's authentication. */
  readonly path: string
  /** Labels for the anonymous English and Chinese login page. */
  readonly label: Readonly<{ en: string; zh: string }>
  /** Query values that identify application launches eligible for automatic sign-in. */
  readonly autoStartQuery?: Readonly<Record<string, string>>
  /** Root query keys copied to the provider route, such as a selected tenant. */
  readonly forwardQuery: readonly string[]
}

/** Localized link rendered for an anonymous browser login provider. */
export interface BrowserLoginOption {
  readonly id: string
  readonly href: string
  readonly label: Readonly<{ en: string; zh: string }>
}

/** Stable claim signed into a browser cookie after Host-side identity verification. */
export interface RemoteBrowserPrincipal {
  /** Principal kind registered by the Host plugin that verified the identity. */
  readonly kind: string
  /** Stable identity within that principal kind. */
  readonly subject: string
}

/** Inputs for issuing an authenticated browser cookie after a trusted external login completes. */
export interface BrowserLoginCompletion {
  readonly request: { readonly headers: { readonly host?: string | undefined } }
  readonly response: {
    readonly headersSent: boolean
    setHeader(name: string, value: string): unknown
  }
  /** Host-verified claim bound to the signed cookie and reconstructed as a Peer principal. */
  readonly principal: RemoteBrowserPrincipal
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'remote-connection/owner-required': Record<string, never>
    'remote-connection/disposed': Record<string, never>
    'remote-connection/unavailable': { readonly reason: RemoteConnectionUnavailable }
    /** The optional Token provider did not publish a login URL for this application. */
    'remote-connection/token-unavailable': Record<string, never>
    'remote-connection/url-too-long': Record<string, never>
  }
}
