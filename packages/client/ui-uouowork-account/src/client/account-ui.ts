/** Client-only account presentation state; it contains no bearer credentials. */
import type { UouoAccountSnapshot, UouoLoginRequest } from '@deepseek-ai/dsh-uouowork-account/types'

/** Status and temporary authorization data shown by the sidebar account menu. */
export interface UouoAccountUiState {
  readonly snapshot: UouoAccountSnapshot | null
  readonly loading: boolean
  readonly error: 'connection' | 'operation' | 'tenant' | null
  readonly loginRequest: UouoLoginRequest | null
  readonly avatarSrc: string | null
  readonly avatarError: 'load' | null
}
