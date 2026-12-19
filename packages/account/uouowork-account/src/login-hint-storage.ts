/** Local email hint restored by the Uouo Work login page. */

import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'

/** The only preference retained across unified Uouo Work sign-out. */
export const LAST_LOGIN_EMAIL_KEY = 'last-login-email'

/** A bounded email address from a validated Uouo account profile. */
export const loginHintEmailSchema = z.email().trim().max(254)

/** Stores only the last account email, outside Uouo browser data and Session history. */
export const loginHintDomainSpec = defineDomain({
  name: 'uouo_login_hint',
  version: 1,
  layout: 'per-record',
  tables: { emails: domainTable<typeof LAST_LOGIN_EMAIL_KEY, string>(loginHintEmailSchema) },
})
