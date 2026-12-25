---
description: "Model adapter for Uouo Work tenant AI Service Center catalogs and inference."
kind: "package-reference"
---

# @deepseek-ai/dsh-llm-uouowork

English | [中文](README.zh.md)

## Summary

This adapter registers the `uouowork` provider route with the `uouo.work` display name. It reads the active tenant's AI Service Center model catalog for selectors and sends inference requests through `ctx.uouoAccount`, which selects the tenant bound to each Session. It does not replace `llm-pi-ai` or custom provider routes.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Mount this plugin beside `@deepseek-ai/dsh-uouowork-account`, `@deepseek-ai/dsh-llm`, and an attachment provider. The plugin registers `uouowork` on `ctx.llm` with the `uouo.work` display name; model display names come from catalog `displayName` values. Each configured model appears once. When a tenant has a default model, that catalog row uses the `__tenant_default__` selection id and a localized badge; each request resolves the alias again against its Session tenant before inference. A live or historical Session's model picker, including a Session that is not currently live, reads the latest catalog for its resolved tenant without a select-to-bind badge. An unstarted top-level Session follows the active tenant after a switch; Sessions with conversation events keep their tenant binding. Old or inactive bindings migrate on use. The adapter rechecks model availability after selection.

Generation requires `GenerateOptions.sessionId`. A missing or unbound Session fails closed. The adapter maps messages, system text, tools, tool results, tool calls, temperature, maximum output tokens, and reasoning effort to the Uouo completion API. It sends the Harness User-Agent and uses the Session tenant for the whole request. Vision-capable catalog entries accept image attachments as data URLs. The non-streaming endpoint's complete result is emitted as text and tool-call chunks with provider usage when available.

Whole-client sign-out cancels all running Agents and leaves their queued inbox entries available for later review. It clears the bearer and in-memory Session bindings. Durable bindings remain; old bindings whose tenant is still active migrate to the signed-in account and origin on next use, while historical Sessions with an inactive or missing binding adopt the active tenant. A top-level Session with no conversation events follows the newly selected tenant; a Session with conversation events keeps its binding.

## Model Experience

### Uouo tenant requests

#### What the model sees

The Uouo service receives the same assembled conversation and active tool declarations that the adapter serializes. For example, the `messages` array contains ordered `system`, `developer`, `user`, `assistant`, and `tool` entries, while `tools` carries the active function schemas. Tenant and account credentials are transport-only. Text-only models receive the Harness image omission projection; vision models receive normalized images. System and developer content blocks are combined into one text string with blank-line separators because the completion API accepts text for those roles. Tool calls return through the normal Harness tool execution path.

#### Token effect

Catalog context and maximum-output values populate route metadata when supplied. Provider usage is preserved; if the provider omits input or output counters, the adapter reports zero for that missing counter. No local token estimate changes the request.

#### KV Cache effect

The adapter does not add a provider-specific cache prefix. Cache behavior is owned by the Uouo tenant model endpoint.

## Known Limitations and Deferred Work

- The completion API is non-streaming, so users see a response only after the server finishes generation.
- Requests above the service limits fail without dropping Session history: 160 messages, 128,000 characters per text field and combined system instructions, 20,000 characters per tool description, an 8 MiB JSON body, and 2,340,000 characters per image data URL. Content-part count has no separate per-message cap and remains bounded by the JSON body limit. Vision requests accept PNG, JPEG, and WebP; GIF is unsupported.
- Live and historical Sessions resolve model metadata against their active bound tenant or the active tenant's latest catalog without binding badges. Historical Sessions with an old identity, origin, or missing binding migrate to the active tenant on use; inference resolves `__tenant_default__` against that Session tenant and is enforced by the Uouo server.
- Model prices are returned by the account service but the current LLM catalog type has no price fields, so the adapter does not display them.

### Dev Note

None.
