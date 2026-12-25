/** Durable tenant bindings for Uouo-owned Session histories. */

import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'
import type { UouoTenantId, UouoUserId } from './types.ts'

const tenantId = z.string().min(1).transform(value => brandString<UouoTenantId>(value))
const userId = z.string().min(1).transform(value => brandString<UouoUserId>(value))
const sessionTenantBindingSchema = z.object({
  tenantId,
  userId,
  ownerKind: z.enum(['owner', 'uouowork-user']).default('owner'),
  origin: z.url(),
  createdAt: z.number().int().nonnegative(),
})

/** One Session's immutable owner and tenant captured at root task creation. */
export type UouoSessionTenantBinding = z.infer<typeof sessionTenantBindingSchema>

/** Storage domain kept outside Session events and credentials. */
export const sessionTenantDomainSpec = defineDomain({
  name: 'uouo_session_tenant',
  version: 1,
  layout: 'per-record',
  tables: { sessions: domainTable<SessionId, UouoSessionTenantBinding>(sessionTenantBindingSchema) },
})
