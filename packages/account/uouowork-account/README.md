---
description: "Host-only Uouo Work account login, tenant selection, and tenant-scoped model calls."
kind: "package-reference"
---

# @deepseek-ai/dsh-uouowork-account

English | [中文](README.zh.md)

## Summary

Sign in to Uouo Work once, then keep its tenant and model access available after the Host restarts. The Host saves the Platform grant in the local credential provider, restores it while it remains valid, and removes it on logout, expiry, or a Platform 401. Use this package in Desktop or a single-operator Web Host; public Web deployments need a registered HTTPS callback. The Remote API exposes account and tenant state without returning credentials to the browser.

## Table of Contents

- [Use this package](#use-this-package)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Load this service in a Desktop Host or a single-operator Web Host. Desktop uses its loopback HTTP callback. Web sets `callbackBaseUrl` to the advertised Web root; public deployments require HTTPS and the exact resulting callback URI in Uouo Work's `HARNESS_WEB_REDIRECT_URIS` configuration. The Web profile authenticates browser requests as the Host owner, so its one Uouo Work account and default tenant are shared by that Host; this composition is not a multi-user Web service. The service registers an anonymous exact callback route and exports the Cordis service as `ctx.uouoAccount`; generated client calls use the `uouoworkAccount` Remote namespace. `getSnapshot`, `watch`, `getServiceOrigin`, `startLogin`, `cancelLogin`, `listTenants`, `listCapabilities`, `switchTenant`, `getAvatar`, `setAvatar`, `getPreferences`, `setPreferences`, and `logout` expose no token or PKCE verifier. `getServiceOrigin` returns the validated Uouo origin for navigation. `getAvatar(userId)` reads the current Matrix profile and its bounded thumbnail through the authenticated Uouo Work Harness API. `setAvatar(userId, value)` uploads a bounded PNG, JPEG, or WebP image; the server decodes and resizes it to a maximum dimension of 256 pixels before updating the shared Matrix avatar and `user_profiles.avatarUrl`. It returns the normalized photo; passing `null` removes it from both. The server derives the Matrix user from the active Harness session and keeps its Matrix admin credential server-side. Legacy Harness-local photo overrides are ignored and removed as the profile is read or updated, so they cannot hide the shared Uouo Work avatar.

`getPreferences(userId)` and `setPreferences(userId, value)` read and update only the supported `displayLanguage` and `themeMode` fields through the Uouo Work Harness preferences API. That API authenticates the Harness bearer separately from the Platform bearer and stores values in the same account preference section used by Uouo Work. The Remote methods never expose the bearer to Client code.

`startLogin(tenantId?)` returns an authorize URL containing `redirect_uri`, `state`, `code_challenge`, optional `tenant_id`, and the remembered `email` hint when available, plus the exact callback URI. The Host owns the verifier. The authorize page posts the approval through the current Uouo login session, then redirects the single-use code to the callback. The Host validates the callback authority, route path, and state before exchanging `{code, code_verifier, redirect_uri}`. Exchange returns the tenant selected by that authorization code; the Host requires that tenant to remain an active membership before completing login.

The Host stores only the last signed-in email as a login hint, never a password. A successful authorization writes the Platform grant and safe account snapshot through the credential provider before reporting sign-in; if that write fails, login fails visibly. Web Agent handoff refreshes memberships from a stored grant and verifies the requested tenant is still active, then issues the Host browser cookie without another OAuth round trip. An absent or expired grant starts PKCE authorization. The callback accepts only a top-level cross-site navigation for the pending state, matches the exact callback authority, and removes the one-use code from the returned Web page URL.

The tenant list includes each active membership's display name, tenant slug, and the signed-in user's membership role. Slug and role are optional in the Host type so older Platform responses remain readable.

`listCapabilities()` returns tenant capability and skill metadata. Skill rows include stored `instructions`; `instructionsAvailable` is true exactly when that text is non-empty. Mappings without stored instructions return an empty string and `false`. Optional `businessDomains` carries Uouo Work's server-owned applicability tags for Harness role curation; old rows may omit it, and unknown tags remain readable for forward compatibility. Plugin rows may include dependency, permission, and risk metadata.

`switchTenant(tenantId)` accepts only an active membership already returned by `listTenants`. It changes the default for Sessions created afterward. `session/created` durably binds a new top-level Session to the current Uouo user, origin, and tenant; a child inherits its parent's binding. A historical Session's binding migrates to the current account identity and origin while its tenant remains active, and a missing or inactive binding binds to the active tenant, so old tasks keep using the current Uouo Work tenant's latest models. Bindings live in the `uouo_session_tenant` storage domain, outside Session events and bearer storage. Login restores bindings whose tenant is still an active membership, then checks the Session creation time before use.

`getTenantForSession(sessionId)`, `listCapabilitiesForSession(sessionId)`, `listModels(signal?)`, `listModelsForSession(sessionId, signal?)`, `listModelsForSelection(sessionId, signal?)`, `bindSessionForModelSelection(sessionId, modelId)`, `completeForSession(sessionId, modelId, request, attribution, signal?)`, `invokeCapabilityForSession(sessionId, capabilityId, input, signal?)`, `handoffTaskForSession(sessionId, input, signal?)`, `getTaskForSession(sessionId, taskId, signal?)`, `createSupplyChainRecordForSession(sessionId, taskId, input, signal?)`, `listSupplyChainRecordsForSession(sessionId, taskId, signal?)`, `getSupplyChainFactsForSession(sessionId, taskId, recordId, signal?)`, `proposeSupplyChainDecisionForSession(sessionId, taskId, recordId, reason?, signal?)`, `planSupplyChainTransferForSession(sessionId, taskId, input, requestId, signal?)`, `executeSupplyChainTransferForSession(sessionId, taskId, recordId, input, requestId, signal?)`, `planSupplyChainProcurementForSession(sessionId, taskId, input, requestId, signal?)`, and `sendTaskMessageForSession(sessionId, input, signal?) are Host-only consumer methods. The current-tenant catalog serves tenant selection. Model pickers read the latest catalog for a live or historical Session's active bound tenant or the current active tenant, including when the Session is not currently live, without binding badges; missing, identity-stale, origin-stale, or inactive bindings read the active tenant catalog and migrate the binding on use. Inference, skills, and capability execution use the migrated Session tenant and send the bearer only to the configured Uouo origin. Direct capability execution accepts the read-only product, Odoo search, platform schedule search, and calendar conflict read ids when the tenant catalog marks them executable without confirmation. Calendar conflict reads require an active tenant member mapped to a positive Odoo user ID and return only up to 500 busy intervals. Schedule and calendar results use dedicated typed adapters and contain only registered summary fields. `createSupplyChainRecordForSession` creates or reuses an idempotent replenishment record after Uouo Work validates Task ownership and the active product variant. Supply-chain reads use the Session fixed tenant and return only records attached to a Task owned by the signed-in user; summaries omit owner, tenant, Task, and workflow/event details. Facts preserve Uouo Work's current source evidence and deterministic calculation, including missing, stale, conflict, and synthetic-data states. Harness Task messages use the existing Agent Task endpoint with source references disabled and `request_approval` fixed by the Host; plan review and action confirmation stay in Uouo Work. Task status summaries include a pending approval scope (`plan` or `action`) without approval content or approver identity. If the response is lost after a message is accepted, callers should read Task status before retrying. Images are serialized as data URLs for vision models; the adapter maps text, system/developer messages, tools, tool calls, temperature, output limits, and reasoning effort.

The model catalog omits unset optional metadata. Per-million prices remain decimal strings so callers retain the tenant's configured precision.

<a id="supply-chain-result-types"></a>
### Supply-chain result types

`UouoSupplyChainFacts` identifies the record scenario and source and marks synthetic data. Replenishment returns its inventory facts and calculation; transfer returns current two-location facts, a deterministic calculation, and `evaluatedAt`; procurement returns its recorded plan and linked source decision, not current inventory. Approval, handoff, and receipt values are bounded summaries for the current decision version; workflow approval status is `unknown` when the current user cannot view that same-tenant workflow. `decisionFreshness` reports whether the recorded decision still matches current facts; `currentInventoryIncluded` is present only when the response can state that fact. Nested business payloads remain JSON objects owned by the corresponding Uouo service.

`UouoSupplyChainRecordSummary` returns the record ID, scenario, title, SKU and catalog IDs, site and location, synthetic marker, source reference, and timestamps. The account service returns only records attached to a Task owned by the signed-in user; it omits owner, tenant, Task, workflow, and execution-event details.

`proposeSupplyChainDecisionForSession(sessionId, taskId, recordId, reason?, signal?)` asks Uouo Work to record or refresh its deterministic replenishment proposal for that owned Task record. It returns a bounded calculation summary marked for review; it cannot approve the decision or execute a connector action.

`planSupplyChainTransferForSession(sessionId, taskId, input, requestId, signal?)` asks Uouo Work to validate the tenant product and read both locations before recording a deterministic transfer proposal. The stable request ID scopes retries; the result contains safe two-location facts and a review-required decision summary, never approval or connector execution.

`executeSupplyChainTransferForSession(sessionId, taskId, recordId, input, requestId, signal?)` sends only `submit` or `reconcile` to Uouo Work’s existing transfer execution route. The Platform verifies the linked Workflow’s actual approval, current facts and prepared draft before submit. Unknown results must be reconciled using the returned idempotency key; the account method returns a bounded status projection, never planning events.

`executeSupplyChainProcurementForSession(sessionId, taskId, recordId, input, requestId, signal?)` uses Uouo Work’s existing procurement execution route for approved submit or reconcile. Uouo Work verifies the prepared draft, current decision approval and authorized connector; Harness cannot prepare or approve. The response contains bounded status only.

`reportSupplyChainExecutionReceiptForSession(sessionId, taskId, recordId, input, requestId, signal?)` records a manual action the user says is complete. Uouo Work revalidates the current approval, handoff and facts, then creates a pending-review receipt. The response omits the user's note and evidence reference; the method does not perform the reported transaction.

The Host shares each tenant's successful model catalog across Sessions for `modelCatalogCacheTtlMs` (default 30 seconds, maximum 5 minutes; zero disables this cache). Concurrent unscoped reads share one request. A Platform HTTP 429 becomes `UOUO_RATE_LIMITED`; when Uouo Work supplies `Retry-After`, the Host blocks another catalog request for that tenant until the delay passes and reports the remaining wait. This avoids using the per-user catalog limit for repeated Session reads; catalog changes appear after the configured cache interval.

`logout()` clears the account, in-memory tenant bindings, and in-flight model calls, removes the saved grant, then attempts server revocation. Durable Session bindings remain; old bindings whose tenant is still active migrate to the signed-in account and origin on next use. It returns `revocation: 'unconfirmed'` when the server cannot confirm; local sign-out still stands. An API 401 expires the matching session, removes its saved grant, and aborts its requests. A failed binding write rejects calls for that Session. A model-catalog HTTP 503 includes the validated Platform error code when the response has one, so tenant-access failures are distinguishable from model-pool failures; the Host does not substitute a local model list. `uouoOrigin` defaults to the production origin `https://app.uouo.work`; development and test deployments use `https://dev.uouo.work`. `apiPathPrefix` defaults to an empty string and prefixes Platform API requests only, leaving Desktop authorization navigation at the origin root. Set it to `/platform-api` when the Uouo Work deployment exposes Platform routes there. The Web bundle selects the development or production origin and sets these values; deployments can replace them in the profile patch. HTTP is accepted only for loopback when `allowLoopbackHttp` is enabled. `requestTimeoutMs` defaults to 30 seconds.

## Model Experience

### Tenant model requests

#### What the model sees

The adapter sends the assembled `messages` array and current tool declarations to the selected Uouo tenant model. It adds no account or tenant identifier to model-visible text. Images reach the provider only when the selected model advertises vision support; files remain the existing read-only file-tool references.

#### Token effect

The adapter maps the catalog's context and output limits into model metadata. The provider owns tokenization and usage reporting; reported input and output usage is copied into the Session's terminal model usage event.

#### KV Cache effect

This adapter adds no cache-specific prompt prefix. Provider-side caching is determined by the selected tenant model and its service configuration.

## Known Limitations and Deferred Work

- The Platform grant is stored through the configured credential provider and restored while it remains unexpired; expiry or server revocation requires a new Uouo authorization. The default local provider restricts the credentials file to the owner OS user, whose processes share access. Session bindings persist separately from Session events; bindings whose tenant remains active are restored, while historical Sessions with an old account identity, old origin, or missing binding migrate or bind to the active tenant during model selection and inference.
- Public Web sign-in requires the exact HTTPS callback URI in Uouo Work's `HARNESS_WEB_REDIRECT_URIS` configuration. A Web Host has one owner account and tenant shared across browsers; multi-user Web isolation requires per-user account state, Session ownership, and file/tool authorization.
- Desktop owns the local callback Host, Office and authorize WebContentsViews, shared persistent partition, deep-link handling, and IPC that opens or closes those views. The authorize view must share the Office partition so it can reuse the Uouo login session.
- The complete endpoint returns one response rather than a token stream. The adapter emits that response as complete text and tool-call chunks after the request finishes.
- Session model IDs and the tenant-default alias are resolved against the Session's bound tenant. Changing the active tenant changes only the tenant assigned to new Sessions; the server validates every selected model against the bound tenant.
- Remote revocation is best effort after local sign-out. A failed request is reported as unconfirmed and does not restore the bearer.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
