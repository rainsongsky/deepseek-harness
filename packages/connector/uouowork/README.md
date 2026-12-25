---
description: "Tenant-scoped Uouo Work skills, read-only business capabilities, and draft Task handoff for DeepSeek Harness."
kind: "package-reference"
---

# @deepseek-ai/dsh-uouowork

English | [中文](README.zh.md)

## Table of Contents

- [Summary](#summary)
- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Summary

Use tenant-published Uouo Work Skills and read-only business capabilities from Harness. Create and continue draft Tasks across eight business domains through Uouo Work's existing Agent flow, then read their status and approval scope. For supply-chain planning, create task-linked replenishment records, read replenishment, transfer, and procurement facts, and record review-required proposals. Submit or reconcile prepared supply-chain actions only after Uouo Work verifies Workflow approval; Uouo Work retains membership checks, confirmations, and audit.

## Use this package

The skill provider lists only tenant entries with stored instructions for the requesting Session. Discovery and loading use that Session's immutable tenant binding, so switching the active tenant does not change an existing task's instructions.

The Sales, Production, Supply Chain, and Business Operations presets filter Skills by server-owned Uouo Work business-domain tags: Sales uses product, partner, message, group, and workflow; Production uses product, workflow, and supply chain; Supply Chain uses supply chain, product, partner, and workflow; Business Operations uses all eight domains. New tenant Skills appear in matching roles when their published catalog item declares a matching domain; untagged legacy Skills and unknown domain labels stay out of business-role catalogs. Standard and nonbusiness presets retain the full tenant catalog; unknown `business-*` presets expose no Uouo Work Skills. The provider rechecks the current preset when loading an instruction, so a candidate discovered under another role cannot be loaded. This is model-context curation only: Uouo Work continues to authorize every capability and Task request, and the existing Task flow remains the only write path. The catalog has a supply-chain Skill, but no production-specific Skill.

For each Skill, the provider replaces references outside its currently executable, linked read-only capabilities in both the description and loaded instructions. Candidate descriptions include the exact direct read-only capability IDs available to that Session, so the model can choose from its current tenant catalog before loading the full instructions. Only linked capabilities are presented for direct Harness calls; other business operations use Uouo Work's existing Task flow.

The capability tool takes the calling Harness Session ID from the Host execution context. The account service resolves that Session's creation-time tenant, and Uouo Work checks current membership, permissions, input schemas, and the capability allowlist on every request. The model must use an exact ID shown for the current Session. If an inferred ID is absent from that tenant catalog, the tool returns a documented `capability_unavailable` result with only the current Session's executable read-only IDs, allowing the model to load the matching Skill and retry without treating the lookup as a business result.

The capability tool cannot execute writes, external writes, or operations that require approval. `uouowork_task_handoff` creates one idempotent draft Task for schedule, meeting, message, group, workflow, product, partner, or supply chain work. After the user asks to start or continue that work, `uouowork_task_continue` sends the request to the existing Uouo Work Agent planner with source references disabled and `request_approval` fixed by the Host. `uouowork_task_status` reads an owned Task summary. Harness cannot approve plans or bypass Uouo Work confirmation.

For a new replenishment analysis, `uouowork_supply_chain_record_create` creates or reuses a record linked to an owned Task. Uouo Work verifies the Task and active product variant and records the link in its planning ledger and Task history. The record is internal; it does not create an order or assert inventory facts. Then use `uouowork_supply_chain_records` to discover safe record summaries and pass its record ID to `uouowork_supply_chain_facts`. Both reads use the Session's fixed tenant and require current user ownership. Harness list reads skip the legacy index backfill and omit owner, tenant, Task, workflow, and execution-event details. Replenishment facts retain Uouo Work's source, time, unit, conflict, freshness, synthetic-data, deterministic calculation, and logistics exception fields. Preserve the distinctions between `source_reports_delay` (the source marks supply delayed), `expected_date_elapsed` (a confirmed supply ETA elapsed), and `expected_date_elapsed_unconfirmed` (an unconfirmed supply ETA elapsed); none alone establishes a customer SLA breach. Transfer facts reread both locations. All scenarios return approval, handoff, and latest receipt summaries only for the current decision version, without receipt notes, evidence, or raw events. Workflow status and whether it approved the current decision are returned only when the current user participates in that same-tenant workflow; otherwise approval status is `unknown`. Procurement facts return a recorded plan and linked historical source decision, marked as not revalidated, and do not include current inventory.

`uouowork_supply_chain_decision` records or refreshes Uouo Work's deterministic replenishment proposal for the owned Task record. The result contains a bounded calculation summary and requires review in Uouo Work; Harness cannot approve the proposal or execute a connector action.

`uouowork_supply_chain_transfer_plan` requests a deterministic proposal for two locations using Uouo Work's product mapping, live facts, and transfer rules. It preserves missing or conflicting evidence and returns no event history; the user still reviews the proposal in Uouo Work.

`uouowork_supply_chain_procurement_plan` requests a procurement proposal from the latest fresh replenishment decision and supplier selection already saved in Uouo Work. The user must choose the confirmed-inbound quantity policy. Uouo Work rechecks supplier access and facts; the tool creates no RFQ, purchase order, or ERP draft.

`uouowork_supply_chain_transfer_execute` exposes only submit and reconcile. Uouo Work requires a prepared draft and an actual Workflow approval for the current decision before submitting through the existing authorized connector. Harness cannot prepare drafts or approve workflows. Unknown outcomes must be reconciled with the original idempotency key; the tool returns status only, without raw events.

`uouowork_supply_chain_procurement_execute` uses the existing procurement execution route for approved submit or reconcile. Uouo Work verifies draft preparation, actual Workflow approval for the current decision, current source facts, and connector authorization. Harness cannot prepare or approve. Unknown outcomes require reconciliation with the original idempotency key.

`uouowork_supply_chain_receipt_report` records a manual purchase or transfer action only after the user says it is complete and supplies its external reference and evidence reference. Uouo Work rechecks the current approved decision, manual handoff, and facts, then records a receipt as `pending_review`. Harness cannot perform the transaction or verify the evidence; authorized reviewers continue in Uouo Work. The response omits the note and evidence reference.

## Understand the implementation

- [`src/index.ts`](src/index.ts) — tenant skill provider and Harness tools.
- [`src/skill-presets.ts`](src/skill-presets.ts) — preset-to-domain mappings for shipped business presets.
- [`src/handoff.ts`](src/handoff.ts) — safe Task summary projection.
- [`../../account/uouowork-account/README.md`](../../account/uouowork-account/README.md) — Uouo login, tenant binding, and model service.
- [Uouo Work Harness API](../../../../uouo.work.chat/docs/deepseek-harness-server-api.md) — tenant catalog, reviewed supply-chain proposals, and approved execution routes.

## Further Exploration

- [Skill subsystem](../../../docs/subsystems/skills.md) — Session-scoped skill discovery.
- [Uouo Work Harness API](../../../../uouo.work.chat/docs/deepseek-harness-server-api.md) — tenant catalog, read-only execution, and reviewed supply-chain proposals.

## Model Experience

### Uouo Work task handoff and continuation

#### What the model sees

The model sends a bounded business domain, optional title, and goal to `uouowork_task_handoff`. Uouo Work creates an idempotent `draft` Task owned by the authenticated user in the tenant bound to the Harness Session. Handoff and status results preserve the selected domain so Harness can keep the task in its business context. After an explicit user request to start or continue, the model sends a source-free message to `uouowork_task_continue`; the Host fixes Agent mode and `request_approval`. `uouowork_task_status` reads only that owner's Task metadata and up to five redacted result/error summaries plus five structured ERP receipts; its `activity` field is `null` when neither is available. A pending approval is summarized as `{ status: "pending", scope: "plan" | "action" }`; review and approval stay in Uouo Work. The response omits approver identity, approval request content, the full goal, private messages, tool events, and credentials.

#### Token effect

The create call records schedule, meeting, message, group, workflow, product, partner, or supply-chain work in the Task goal and returns its identifier, title, status, timestamps, and a link to the exact Task in Uouo Work. After the user asks to start or continue, the Harness sends a source-free request to the existing Uouo Work Agent, which applies its published Skills and existing permission, confirmation, and audit flow. Read-only catalog queries may use the Harness capability tool directly; writes stay in the Uouo Work Task flow. Message and group work also requires the user's explicit, revocable delegation in Uouo Work. Status reads return authoritative progress and pending approval scope; review and confirmation stay at the linked Task in Uouo Work. Harness cannot approve or reject plans or confirm actions.

#### KV Cache effect

The schema is stable across Sessions; tenant Skills and capability results remain separate inputs owned by their existing providers.

## Known Limitations and Deferred Work

- Harness can start or continue the existing Uouo Work Agent Task flow, but it does not render approval controls or cancel a running Uouo Work Task. The Harness Task API never receives a Matrix token. Matrix message and group operations remain unavailable unless the user opts into delegation on the Uouo Work authorization page. Uouo Work stores the token encrypted, binds it to the Harness Session and tenant, and rechecks the current session, membership, and Space access for each Task request. Users can revoke one tenant delegation or sign out to remove all delegations for the Session. Message and group writes still use Uouo Work's existing permission, confirmation, and audit flow. Task status includes structured ERP receipts when the existing Agent records them; supply-chain record facts include separate bounded approval, handoff, and receipt summaries. If a request times out, users should check Task status before retrying. Users review proposed plans and confirm actions in Uouo Work through the exact Task link.
- The facts tool preserves Uouo Work's validated scenario, source, fact, plan, decision freshness, approval, handoff, receipt, and current-inventory-inclusion fields alongside replenishment and live transfer calculations. Receipts expose bounded status and review summaries; notes, evidence, and raw events remain private. Workflow approval status is confirmed against the linked same-tenant workflow and returned only to its participant. Approval, handoff, and receipt summaries match the current scenario decision, including procurement. Procurement returns its recorded plan and linked historical source decision and explicitly omits current inventory. Logistics exceptions already present in the Uouo Work replenishment projection are available to the Harness model, but broader planning reads still need projections over existing Uouo Work domain services. The built-in Odoo supply-chain fact adapter currently reads mapped on-hand inventory only; demand history, open inbound supply, and supplier terms require an approved CSV import or another tenant-configured source. The built-in Odoo adapter does not map supply-chain transfer or procurement draft, submit, and reconciliation operations; those require explicit tenant connector mappings. The existing Odoo RFQ flow is separate from these supply-chain connector operations. Uouo Work can record a manually completed action for review, but Harness does not perform the purchase or transfer.
- The generic read-only capability allowlist covers product and external partner search plus `business.schedules.search`, `business.partners.search`, `business.workflows.search`, `business.products.search`, and `calendar.conflicts.read`. Schedule results reuse Uouo Work's existing handler, actor visibility filter, output schema, and business-query audit. Calendar conflict reads require the active member's Odoo user mapping and return only bounded busy intervals from that user's calendar. Internal partner search reuses its object authorization and safe summary projection. Workflow search lists visible template summaries without starting a workflow; internal product search reuses the tenant product catalog handler. The account adapter accepts only the documented result fields. Meeting creation, message and group operations, workflow changes, and other supply-chain actions continue through tenant-published Skills and Uouo Work Agent Task flows; Matrix user operations require the user's explicit, revocable delegation.

### Dev Note

<details>
<summary>Working context for maintainers</summary>

None.

</details>
