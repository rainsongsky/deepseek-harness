/** Legacy local avatar records retained for cleanup after profile photos became platform-synced. */

import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'
import type { UouoUserId } from './types.ts'

/** Maximum encoded avatar accepted from the account menu and sent to Uouo Work. */
export const MAX_AVATAR_DATA_URL_LENGTH = 96_000

/** One bounded raster image encoded by the account menu's image processor. */
export const avatarDataUrlSchema = z.string().max(MAX_AVATAR_DATA_URL_LENGTH)
  .regex(/^data:image\/(?:webp|png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/u)

/** Legacy durable avatars keyed by Uouo Work user id and stored outside Session history. */
export const accountAvatarDomainSpec = defineDomain({
  name: 'uouo_account_avatar',
  version: 1,
  layout: 'per-record',
  tables: { avatars: domainTable<UouoUserId, string>(avatarDataUrlSchema) },
})
