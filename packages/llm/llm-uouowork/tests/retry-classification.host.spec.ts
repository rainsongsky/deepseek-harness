/**
 * Transient Uouo Work transport failures become provider-neutral retryable
 * LLM failures while permanent account failures keep their Uouo codes.
 */

import { brandString } from '@deepseek-ai/dsh-brand'
import type { LlmAdapter, GenerateOptions } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { UouoAccountError } from '@deepseek-ai/dsh-uouowork-account'
import { describe, expect, it } from 'vitest'
import { apply } from '../src/index.ts'

function adapterWithFailure(error: UouoAccountError): LlmAdapter {
  let adapter: LlmAdapter | undefined
  const ctx = {
    effect: (register: () => unknown) => {
      const dispose = register()
      return () => { if (typeof dispose === 'function') dispose() }
    },
    llm: {
      registerAdapter: (_providers: readonly string[], registered: LlmAdapter) => {
        adapter = registered
        return () => {}
      },
    },
    uouoAccount: {
      completeForSession: async () => { throw error },
    },
    attachments: {},
    on: () => () => {},
    inject: () => {},
  }
  apply(ctx as never)
  if (adapter === undefined) throw new Error('test adapter did not register')
  return adapter
}

function request(): GenerateOptions {
  return {
    provider: 'uouowork',
    model: 'tenant-model',
    sessionId: brandString<SessionId>('retry-session'),
    messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }],
  } as never
}

describe('Uouo Work retry classification', () => {
  it('maps transient HTTP 5xx completion failures to SERVER', async () => {
    const adapter = adapterWithFailure(new UouoAccountError(
      'Uouo Work returned HTTP 502 (INVALID_PROVIDER_RESPONSE).',
      'UOUO_API_FAILED',
      { transient: true },
    ))
    const stream = adapter.stream(request())[Symbol.asyncIterator]()
    await expect(stream.next()).rejects.toMatchObject({ code: 'SERVER' })
  })

  it('maps rate limiting to RATE_LIMIT with its retry delay and keeps permanent failures unchanged', async () => {
    const limited = adapterWithFailure(new UouoAccountError(
      'Uouo Work returned HTTP 429.',
      'UOUO_RATE_LIMITED',
      { retryAfterMs: 1_200 },
    ))
    await expect(limited.stream(request())[Symbol.asyncIterator]().next()).rejects.toMatchObject({
      code: 'RATE_LIMIT',
      failure: { providerRetryAfterMs: 1_200 },
    })

    const permanent = adapterWithFailure(new UouoAccountError(
      'Uouo Work returned HTTP 400.',
      'UOUO_API_FAILED',
    ))
    await expect(permanent.stream(request())[Symbol.asyncIterator]().next()).rejects.toMatchObject({ code: 'UOUO_API_FAILED' })
  })
})
