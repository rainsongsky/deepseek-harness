/** Stable failures raised by Uouo Work account and tenant requests. */

import { HarnessError } from '@deepseek-ai/dsh-error'

/** Machine-readable Uouo Work service failures. */
export type UouoAccountErrorCode =
  | 'UOUO_SIGN_IN_REQUIRED'
  | 'UOUO_LOGIN_IN_PROGRESS'
  | 'UOUO_LOGIN_ATTEMPT_MISSING'
  | 'UOUO_LOGIN_FAILED'
  | 'UOUO_SESSION_UNBOUND'
  | 'UOUO_SESSION_BINDING_FAILED'
  | 'UOUO_TENANT_UNAVAILABLE'
  | 'UOUO_MODEL_DEFAULT_UNAVAILABLE'
  | 'UOUO_MODEL_UNAVAILABLE'
  | 'UOUO_SESSION_EXPIRED'
  | 'UOUO_RATE_LIMITED'
  | 'UOUO_API_FAILED'
  | 'UOUO_REQUEST_INVALID'
  | 'UOUO_REQUEST_TOO_LARGE'
  | 'UOUO_CAPABILITY_REQUIRES_AGENT_CONFIRMATION'
  | 'UOUO_CAPABILITY_NOT_IMPLEMENTED'
  | 'UOUO_RESPONSE_INVALID'
  | 'UOUO_AVATAR_INVALID'
  | 'UOUO_AVATAR_STORAGE_FAILED'
  | 'UOUO_CREDENTIAL_STORAGE_FAILED'
  | 'UOUO_CALLBACK_UNAVAILABLE'
  | 'UOUO_BROWSER_IDENTITY_MISMATCH'
  | 'UOUO_HOST_CHALLENGE_INVALID'
  | 'UOUO_CLOSED'

/** Error with a stable code for account, tenant, and inference consumers. */
export class UouoAccountError extends HarnessError {
  /** Delay requested by Uouo Work before another request, when supplied. */
  readonly retryAfterMs: number | undefined
  /** Whether retrying the same Uouo Work request can succeed after a service-side failure. */
  readonly transient: boolean

  /**
   * @param message - action-oriented failure summary without bearer or response data.
   * @param code - stable Uouo account failure category.
   * @param options - optional cause, retry delay, and transient-failure classification.
   */
  constructor(message: string, code: UouoAccountErrorCode, options?: ErrorOptions & { retryAfterMs?: number; transient?: boolean }) {
    const { retryAfterMs, transient, ...errorOptions } = options ?? {}
    super(message, code, errorOptions)
    this.retryAfterMs = retryAfterMs
    this.transient = transient === true
  }
}
