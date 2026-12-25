/** Tenant AI Service Center provider for the Uouo Work account. */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type { AttachmentStore, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { brandString } from '@deepseek-ai/dsh-brand'
import { LlmAdapter, LlmError, attributionHeaders, offloadedImageText } from '@deepseek-ai/dsh-llm'
import { UOUO_TENANT_DEFAULT_MODEL_ID, UouoAccountError } from '@deepseek-ai/dsh-uouowork-account'
import type {
  GenerateOptions, LlmModelInfo, LlmProviderInfo, LlmResolvedModelInfo, PreparedAdapterCall, StreamChunk, ToolCallId,
} from '@deepseek-ai/dsh-llm'
import type { UouoWorkAccount, UouoCompletionRequest, UouoModel } from '@deepseek-ai/dsh-uouowork-account'
import { installUouoTaskCancellation } from './account-tasks.ts'

export const name = 'llm-uouowork'
export const inject = ['llm', 'uouoAccount', 'attachments']

const PROVIDER = 'uouowork'
const MAX_MESSAGES = 160
const MAX_TEXT_LENGTH = 128_000
const MAX_TOOL_DESCRIPTION_LENGTH = 20_000
const MAX_IMAGE_DATA_URL_LENGTH = 2_340_000
const IMAGE_MEDIA_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])

/** Register the Uouo tenant-backed LLM route. */
export function apply(ctx: Context): void {
  const adapter = new UouoWorkAdapter(ctx.uouoAccount, ctx.attachments)
  ctx.effect(() => ctx.llm.registerAdapter([PROVIDER], adapter), 'llm-uouowork: provider route')
  ctx.effect(() => {
    const changed = (): void => { ctx.emit('llm/models-updated', PROVIDER) }
    const stopTenant = ctx.on('uouo-account/tenant-changed', changed)
    const stopSignOut = ctx.on('uouo-account/signed-out', changed)
    return () => { stopTenant(); stopSignOut() }
  }, 'llm-uouowork: tenant catalog updates')
  installUouoTaskCancellation(ctx)
}

class UouoWorkAdapter extends LlmAdapter {
  /** @param account - Host-only Uouo account service. @param attachments - Host attachment reader for model images. */
  constructor(private readonly account: UouoWorkAccount, private readonly attachments: AttachmentStore) {
    super()
  }

  /** Describe the tenant model route. @param provider - registered route. @returns provider identity. */
  override providerInfo(provider: string): LlmProviderInfo {
    return { id: provider, name: 'uouo.work' }
  }

  /** Load the currently selected tenant's AI Service Center models. @param provider - registered route. @returns selectable models. */
  override async listModels(provider: string, sessionId?: GenerateOptions['sessionId']): Promise<readonly LlmModelInfo[]> {
    if (provider !== PROVIDER) return []
    const catalog = sessionId === undefined
      ? await this.account.listModels()
      : await this.account.listModelsForSelection(sessionId)
    return catalog.models.map(model => model.id === catalog.defaultModelId
      ? modelInfo(provider, model, UOUO_TENANT_DEFAULT_MODEL_ID, model.displayName, {
        text: { en: 'Tenant default', zh: '租户默认' }, tone: 'neutral',
      })
      : modelInfo(provider, model))
  }

  /** Verify a selected Uouo model and bind an unbound historical Session to the active tenant. */
  override async commitModelSelection(
    provider: string,
    model: string,
    sessionId?: GenerateOptions['sessionId'],
  ): Promise<boolean> {
    if (provider !== PROVIDER) return false
    if (sessionId === undefined) throw new LlmError('Uouo Work model selection requires a Session.', 'INVALID_REQUEST')
    return this.account.bindSessionForModelSelection(sessionId, model)
  }

  /** Resolve catalog metadata when available; the server remains authoritative for Session-bound tenant calls. */
  override async resolveModel(
    provider: string,
    modelId: string,
    signal?: AbortSignal,
    sessionId?: GenerateOptions['sessionId'],
  ): Promise<LlmResolvedModelInfo> {
    const catalog = sessionId === undefined
      ? await this.account.listModels(signal)
      : await this.account.listModelsForSelection(sessionId, signal)
    const resolvedModelId = modelId === UOUO_TENANT_DEFAULT_MODEL_ID ? catalog.defaultModelId : modelId
    if (resolvedModelId === null) {
      throw new LlmError('The current tenant has no default Uouo Work model configured.', 'UNKNOWN_MODEL')
    }
    const model = catalog.models.find(entry => entry.id === resolvedModelId)
    if (model === undefined) return { provider, id: modelId, name: modelId, inputModalities: ['text'] }
    return {
      ...modelInfo(
        provider, model, modelId,
        modelId === UOUO_TENANT_DEFAULT_MODEL_ID ? `${model.displayName} (tenant default)` : model.displayName,
      ),
      ...model.contextTokens === undefined ? {} : { context: { contextWindow: model.contextTokens } },
      ...model.maxOutputTokens === undefined ? {} : { defaultMaxTokens: model.maxOutputTokens },
      systemPromptUpdate: 'in-history',
    }
  }

  /** Resolve request metadata and bind dispatch to this adapter instance. */
  override async prepareCall(
    provider: string,
    model: string,
    signal?: AbortSignal,
    sessionId?: GenerateOptions['sessionId'],
  ): Promise<PreparedAdapterCall> {
    return {
      model: await this.resolveModel(provider, model, signal, sessionId),
      stream: (options: GenerateOptions) => this.stream(options),
    }
  }

  /**
   * Send a complete request to the tenant bound to `sessionId` and project the response into harness chunks.
   * @param options - fully assembled model request.
   * @returns ordered response chunks ending in a terminal finish.
   */
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const sessionId = options.sessionId
    if (sessionId === undefined) throw new LlmError('Uouo Work requests require a tenant-bound Session.', 'INVALID_REQUEST')
    if (options.messages.length > MAX_MESSAGES) {
      throw new LlmError(`Uouo Work accepts at most ${MAX_MESSAGES} messages per request.`, 'INVALID_REQUEST')
    }
    const messages = await projectMessages(options, this.attachments)
    const request: UouoCompletionRequest = {
      ...(options.system === undefined ? {} : { system: options.system }),
      messages,
      ...(options.tools === undefined ? {} : {
        tools: options.tools.map(tool => ({
          type: 'function' as const,
          function: { name: tool.name, description: tool.description, parameters: tool.parameters },
        })),
      }),
      ...(options.maxTokens === undefined ? {} : { max_output_tokens: options.maxTokens }),
      ...(options.temperature === undefined ? {} : { temperature: options.temperature }),
      ...(options.reasoningEffort === undefined ? {} : { reasoning_effort: options.reasoningEffort }),
    }
    assertRequestLimits(request)

    let completion
    try {
      completion = await this.account.completeForSession(
        sessionId, options.model, request, attributionHeaders(), options.signal,
      )
    } catch (error) {
      if (options.signal?.aborted === true) throw error
      if (isUouoAccountError(error)) {
        const code = error.code === 'UOUO_RATE_LIMITED'
          ? 'RATE_LIMIT'
          : error.transient ? 'SERVER' : error.code
        throw LlmError.fromFailure({
          message: error.message,
          code,
          ...(error.retryAfterMs === undefined ? {} : { providerRetryAfterMs: error.retryAfterMs }),
        }, { cause: error })
      }
      throw new LlmError('Uouo Work model request failed.', 'TRANSPORT', { cause: error })
    }

    let index = 0
    if (completion.text.length > 0) {
      const textIndex = index++
      yield { type: 'block-start', index: textIndex, blockType: 'text' }
      yield { type: 'text-delta', index: textIndex, text: completion.text }
      yield { type: 'block-end', index: textIndex, block: { type: 'text', text: completion.text } }
    }
    for (const toolCall of completion.toolCalls ?? []) {
      const toolIndex = index++
      const id = brandString<ToolCallId>(toolCall.id)
      yield { type: 'block-start', index: toolIndex, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: toolIndex, id, name: toolCall.name, argumentsDelta: toolCall.arguments }
      yield {
        type: 'block-end', index: toolIndex,
        block: { type: 'tool-call', id, name: toolCall.name, arguments: toolCall.arguments },
      }
    }
    if (completion.usage !== undefined) {
      const usage = completion.usage
      yield {
        type: 'usage', usage: {
          inputTokens: usage.inputTokens ?? 0,
          outputTokens: usage.outputTokens ?? 0,
          ...usage.totalTokens === undefined ? {} : { totalTokens: usage.totalTokens },
        },
      }
    }
    if (index === 0) throw new LlmError('Uouo Work returned an empty model response.', 'EMPTY_RESPONSE')
    yield { type: 'finish', reason: { kind: (completion.toolCalls?.length ?? 0) > 0 ? 'tool-calls' : 'stop' } }
  }

  /** Keep normalized images unchanged for the server's vision-capable model path. */
  override imageRequestTarget(_provider: string, _model: string, image: ImageAttachmentRef) {
    return { width: image.width, height: image.height, maxImageBytes: image.bytes, imageTargetBytes: image.bytes }
  }
}

function modelInfo(
  provider: string,
  model: UouoModel,
  id: string = model.id,
  name: string = model.displayName,
  badge?: LlmModelInfo['badge'],
): LlmModelInfo {
  return {
    provider, id, name,
    description: model.providerType,
    inputModalities: model.supportsVision ? ['text', 'image'] : ['text'],
    ...(badge === undefined ? {} : { badge }),
  }
}

async function projectMessages(options: GenerateOptions, attachments: AttachmentStore): Promise<UouoCompletionRequest['messages']> {
  const projected: UouoCompletionRequest['messages'][number][] = []
  for (const message of options.messages) {
    const parts: Record<string, unknown>[] = []
    const calls: NonNullable<UouoCompletionRequest['messages'][number]['tool_calls']>[number][] = []
    for (const block of message.content) {
      switch (block.type) {
        case 'text':
        case 'reasoning':
          parts.push({ type: 'text', text: block.text })
          break
        case 'image':
          if (block.offloaded === true) {
            parts.push({ type: 'text', text: offloadedImageText(block.attachment) })
          } else {
            if (!IMAGE_MEDIA_TYPES.has(block.attachment.mediaType)) {
              throw new LlmError('Uouo Work vision requests accept PNG, JPEG, and WebP images.', 'UNSUPPORTED_CONTENT')
            }
            const stored = await attachments.readImage(block.attachment, options.signal)
            if (!IMAGE_MEDIA_TYPES.has(stored.ref.mediaType)) {
              throw new LlmError('The normalized image format is not supported by Uouo Work vision.', 'UNSUPPORTED_CONTENT')
            }
            const prefix = `data:${stored.ref.mediaType};base64,`
            const dataUrlLength = prefix.length + 4 * Math.ceil(stored.data.byteLength / 3)
            if (dataUrlLength > MAX_IMAGE_DATA_URL_LENGTH) {
              throw new LlmError('This image is too large for the Uouo Work vision endpoint.', 'UNSUPPORTED_CONTENT')
            }
            const encoded = Buffer.from(stored.data).toString('base64')
            parts.push({ type: 'image_url', image_url: { url: `${prefix}${encoded}` } })
          }
          break
        case 'file':
          parts.push({ type: 'text', text: `[File ${block.attachment.name} is available to file tools.]` })
          break
        case 'tool-call':
          calls.push({
            id: block.id, type: 'function',
            function: { name: block.name, arguments: block.arguments },
          })
          break
        case 'tool-addition':
        case 'tool-removal':
          break
        default:
          // ContentBlock is extension-open: unsupported blocks stay out of this provider projection.
          break
      }
    }
    const textOnlyRole = message.role === 'system' || message.role === 'developer'
    if (textOnlyRole && parts.some(part => part.type !== 'text')) {
      throw new LlmError('Uouo Work system and developer messages accept text content only.', 'UNSUPPORTED_CONTENT')
    }
    const content = textOnlyRole
      ? parts.flatMap(part => typeof part.text === 'string' && part.text !== '' ? [part.text] : []).join('\n\n')
      : parts.length === 0 ? '' : parts.length === 1 && parts[0]?.type === 'text'
        ? typeof parts[0].text === 'string' ? parts[0].text : '' : parts
    projected.push({
      role: message.role,
      content,
      ...(message.role === 'tool' ? { tool_call_id: message.toolCallId } : {}),
      ...(calls.length === 0 ? {} : { tool_calls: calls }),
    })
  }
  return projected
}

function assertRequestLimits(request: UouoCompletionRequest): void {
  let modelSystemLength = 0
  let hasSystemContent = false
  const addSystemContent = (content: string): void => {
    if (content === '') return
    modelSystemLength += (hasSystemContent ? 2 : 0) + content.length
    hasSystemContent = true
  }
  if (request.system !== undefined) addSystemContent(request.system)
  for (const message of request.messages) {
    if (typeof message.content === 'string') {
      if (message.content.length > MAX_TEXT_LENGTH) {
        throw new LlmError(`Uouo Work accepts text fields up to ${MAX_TEXT_LENGTH} characters.`, 'INVALID_REQUEST')
      }
      if (message.role === 'system' || message.role === 'developer') addSystemContent(message.content)
    } else {
      for (const part of message.content) {
        if (part.type === 'text' && typeof part.text === 'string' && part.text.length > MAX_TEXT_LENGTH) {
          throw new LlmError(`Uouo Work accepts text fields up to ${MAX_TEXT_LENGTH} characters.`, 'INVALID_REQUEST')
        }
      }
    }
    for (const toolCall of message.tool_calls ?? []) {
      if (toolCall.function.arguments.length > MAX_TEXT_LENGTH) {
        throw new LlmError(`Uouo Work accepts text fields up to ${MAX_TEXT_LENGTH} characters.`, 'INVALID_REQUEST')
      }
    }
  }
  for (const tool of request.tools ?? []) {
    if (tool.function.description.length > MAX_TOOL_DESCRIPTION_LENGTH) {
      throw new LlmError('Uouo Work accepts tool descriptions up to 20,000 characters.', 'INVALID_REQUEST')
    }
  }
  if (modelSystemLength > MAX_TEXT_LENGTH) {
    throw new LlmError(`Uouo Work accepts combined system instructions up to ${MAX_TEXT_LENGTH} characters.`, 'INVALID_REQUEST')
  }
}

function isUouoAccountError(error: unknown): error is UouoAccountError {
  return error instanceof UouoAccountError
}
