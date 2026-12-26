import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { UouoWorkAccount } from '../src/index.ts'

const token = 'host-only-platform-bearer'
const schema = z.object({ ok: z.boolean() })

afterEach(() => vi.unstubAllGlobals())

function accountClient() {
  const account = Object.create(UouoWorkAccount.prototype) as UouoWorkAccount
  const expireSession = vi.fn()
  Object.defineProperties(account, {
    origin: { value: 'https://dev.uouo.work' },
    apiPathPrefix: { value: '/platform-api' },
    requestTimeout: { value: 30_000 },
    lifetime: { value: new AbortController() },
    expireSession: { value: expireSession },
  })
  return { account, expireSession }
}

function installFetch(statusByPath: (path: string) => number) {
  const calls: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = input instanceof URL ? input : new URL(input instanceof Request ? input.url : input)
    calls.push(url.pathname)
    return new Response(JSON.stringify({ ok: true }), { status: statusByPath(url.pathname) })
  }))
  return calls
}

function requestJson(account: UouoWorkAccount, path: string, init: RequestInit): Promise<unknown> {
  const method = (account as unknown as {
    requestJson: (path: string, init: RequestInit, schema: z.ZodType<{ ok: boolean }>) => Promise<unknown>
  }).requestJson
  return method.call(account, path, init, schema)
}

describe('Uouo Work 401 confirmation', () => {
  it('does not clear the grant when a single path returns 401 but the session probe still succeeds', async () => {
    const { account, expireSession } = accountClient()
    const calls = installFetch(path => path.endsWith('/api/v1/harness/avatar') ? 200 : 401)
    await expect(requestJson(account, '/api/v1/business/tenant/members', {
      headers: { authorization: `Bearer ${token}` },
    })).rejects.toMatchObject({ code: 'UOUO_API_FAILED', transient: true })
    expect(expireSession).not.toHaveBeenCalled()
    expect(calls).toEqual([
      '/platform-api/api/v1/business/tenant/members',
      '/platform-api/api/v1/harness/avatar',
    ])
  })

  it('clears the grant and emits signed-out when the session probe also returns 401', async () => {
    const { account, expireSession } = accountClient()
    installFetch(() => 401)
    await expect(requestJson(account, '/api/v1/business/tenant/members', {
      headers: { authorization: `Bearer ${token}` },
    })).rejects.toMatchObject({ code: 'UOUO_SIGN_IN_REQUIRED' })
    expect(expireSession).toHaveBeenCalledWith(token)
  })

  it('treats a transient probe failure as a transient API error instead of signing out', async () => {
    const { account, expireSession } = accountClient()
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof URL ? input : new URL(input instanceof Request ? input.url : input)
      if (url.pathname.endsWith('/api/v1/harness/avatar')) throw new Error('network down')
      return new Response(JSON.stringify({ ok: true }), { status: 401 })
    }))
    await expect(requestJson(account, '/api/v1/business/tenant/members', {
      headers: { authorization: `Bearer ${token}` },
    })).rejects.toMatchObject({ code: 'UOUO_API_FAILED', transient: true })
    expect(expireSession).not.toHaveBeenCalled()
  })
})
