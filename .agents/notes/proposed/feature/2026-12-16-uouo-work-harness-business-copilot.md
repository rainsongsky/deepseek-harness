# Agent Note: Uouo.Work and DeepSeek Harness business Copilot

Status: proposed

English | [中文](2026-12-16-uouo-work-harness-business-copilot.zh.md)

## Problem

Uouo.Work already contains tenant-scoped business capabilities, published Skills, business workflows, ERP connectors, and an internal Agent task lifecycle. DeepSeek Harness is integrated as an alternate Agent workbench and can read Uouo.Work tenant models, Skills, and capability catalogs. The product question is how to use Harness's stronger Agent runtime for business work while inheriting Uouo.Work's existing business operations and controls.

The current bridge has moved beyond the original read-only integration. `packages/connector/uouowork/src/index.ts` loads tenant Skill bodies, exposes the server-approved direct read capabilities, creates and continues Uouo.Work Tasks across eight domains, reads task/plan/run status and structured outcomes, creates task-linked replenishment analysis records and exposes supply-chain planning, approved execution, reconciliation, and manual execution receipt reporting. Uouo.Work owns the authenticated task lifecycle and remains the authority for approval, external side effects, and evidence review. A Skill being visible in Harness still does not authorize every Capability named by that Skill.

The user-visible objective covers Uouo.Work schedule, meetings, messages, groups, workflows, products, and partner records, including customers and suppliers. Supply Chain Copilot is one initial scenario within that scope. The proposal must preserve existing business integrations and identify the code gaps between the internal Agent and Harness, rather than proposing a new connection to each business system.

This analysis follows the current `uouo.work.chat` working tree and the Harness source tree. The Uouo.Work checkout contains unrelated uncommitted work, and these findings describe the inspected files rather than a production release. Key references are `docs/product-plan-uouowork-deepseek-harness-integration-2026-12-14.md`, `docs/agent-skill-capability-matrix-2026-12-04.md`, `docs/agent-harness-runtime.md`, `docs/product-plan-supply-chain-copilot-2026-12.md`, `server/domain/agentContentCatalog.ts`, `server/domain/agentCapabilityRegistry.ts`, `server/routes/harnessCapabilityRoutes.ts`, and `server/platform/supplyChainReadService.ts` in `uouo.work.chat`.

## Proposal

Position DeepSeek Harness as the Agent runtime and workbench, and Uouo.Work as the business capability and transaction authority. Harness owns natural-language interaction, richer planning, task continuity, optional role delegation, and result presentation. Uouo.Work continues to own tenant identity, business records, Capability authorization, existing connector mappings, confirmation, workflow state, external writes, audit, and business-result verification.

Extend the current Uouo.Work Harness connector so it can inherit existing published Skills and route business execution into existing Uouo.Work Capability and Task/Plan/Run/Step handlers. Do not implement a second schedule, messaging, group, partner, product, workflow, procurement, or ERP connector in Harness. Direct read-only calls can remain lightweight where the current Harness API supports them. Writes and multi-step business actions must enter the existing Uouo.Work confirmation and execution lifecycle, then return task/run references, progress, approval requests, and verified receipts to Harness.

The complete business scope is required: schedule, meetings, messages, groups, workflows, products, and partner records for customers, suppliers, and other partner types. Staged delivery may sequence validation and write enablement, but each domain must be represented in the capability inventory and integration design.

### What the code already provides

| Area | Existing Uouo.Work path | Current Harness integration | Product implication |
|---|---|---|---|
| Identity and tenant | Harness authorization, session, tenant validation, and tenant model APIs | `uouowork-account` binds each Harness session to a Uouo.Work tenant | Keep this integration and tenant binding; do not create another login or tenant directory |
| Skill and Expert catalog | Published platform/tenant Skill and Expert items with versioned instructions and Capability IDs | The connector dynamically loads the tenant's published Skill bodies; direct capability instructions are filtered to executable read-only entries | Reuse Uouo.Work Skills as source of process knowledge; expose a Skill only with its compatible executable operations |
| Schedule and meetings | `business.schedules.search`, schedule create/update/cancel, video meeting creation; meeting-type schedules are supported | Domain task handoff is available; only server-allowlisted reads execute directly in Harness | Route writes and richer schedule/meeting workflows through the existing Uouo.Work Agent execution lifecycle; verify each Skill's operation path before enabling a scenario |
| Messages and groups | Read selected/recent room context; search, send, broadcast, edit, redact; list/read/create/update groups and manage membership with controls | Domain task handoff is available; generic direct execution is not enabled for these operations | Preserve room membership checks, task room authorization, recipient confirmation, and existing Matrix execution |
| Workflows | Workflow template search/draft/update/archive, workflow start/attach, human approvals, and instance status | Harness can continue a handed-off Task and read task/plan/run summaries; approval actions remain in Uouo.Work | Reuse the existing WorkflowInstance and approval state; keep authoritative approval in Uouo.Work and expose its current state to Harness |
| Products and partners | Tenant product/partner search, create/update/archive, supplier relationships, and scoped directories | Direct Harness execution currently supports a small product/ERP search allowlist; other work can be handed off by domain Task | Reuse Uouo.Work directory and object authorization; never copy partner/product tables into Harness |
| ERP and procurement | Fixed Odoo capability mappings, Odoo read/write paths, internal RFQ/quote approval and reconciliation | Harness catalog may show connector operations, but only allowlisted read capabilities are directly executable | Reuse fixed connector mappings and approval workflows; do not expose arbitrary Odoo models or operations |
| Supply chain | Supply Chain Connector contract, Odoo inventory adapter, mapped CSV adapter, replenishment rules, facts and conflicts, procurement RFQ workflow | Harness discovers owned Task-linked records, reads facts, records deterministic replenishment/transfer/procurement proposals, requests eligible approved execution or reconciliation, and reports user-completed manual actions for Uouo.Work review | Compose existing supply-chain services and connector paths; validate real tenant source coverage before claiming production end-to-end results |

Uouo.Work's platform catalog already contains a broad Business Skill and object Skills for messaging, groups, meetings, members, departments, partners, products, schedules, workflows, and automations, plus an Odoo Skill. These are procedure and capability descriptions, not separate autonomous Agents. Preserve their existing versioning, tenant publication, permissions, and validation behavior.

### Target architecture

```text
User
  -> DeepSeek Harness Agent (conversation, planning, role preset, optional delegation)
  -> Uouo.Work Harness connector (session-bound catalog, read calls, task/action handoff)
  -> Uouo.Work business API and existing Agent Task / Plan / Run / Step
  -> Capability Registry / Dispatcher / existing business services and connectors
  -> WorkflowInstance / approval / external system receipt
  -> verified status and evidence returned to Harness
```

Harness calls Uouo.Work using the existing Harness session bound to the tenant and actor. Uouo.Work revalidates tenant membership, business permissions, object scope, Skill/Capability version, input schema, confirmation, idempotency, and connector allowlist on each action. Harness never receives database access, Matrix credentials, or raw ERP credentials.

Add one business-task handoff capability to the Harness connector only if existing APIs cannot express the required operation. It should accept a user goal and a bounded set of selected objects/actions, then create or continue a Uouo.Work Agent Task through the existing service. Uouo.Work remains the owner of Plan/Run/Step execution for business side effects. The handoff returns a stable task reference and status; Harness can query or resume that task and present the approval request and verified outcome. Do not add a second workflow engine or duplicate business state in Harness Sessions.

Keep the existing direct read-only tool for simple supported queries. Gradually widen direct reads only through a server-owned allowlist and the same authorization/audit helpers. Do not widen it to generic writes. Where a business process needs multiple dependent actions, use the existing Uouo.Work execution path instead of sequencing raw connector calls from the model.

### Agent, Skill, and Copilot composition

Use Harness Agent presets for stable roles that need different instructions, Skill selections, or tool allowlists: Supply Chain Copilot, Sales Copilot, Production Copilot, and general Business Operations Copilot are candidate roles. They share the same Uouo.Work connector and business authority. The role name does not grant data access; authorization remains per user, tenant, object, and action.

Inherit the existing Uouo.Work Skills instead of copying or rewriting them. Keep process steps, required fields, exception rules, and business vocabulary in the versioned Uouo.Work Skill. Harness presets add only the role-level planning style and task coordination guidance. A selected Skill must have an explicit dependency check that says which inherited Capabilities are executable directly and which must be handed off to Uouo.Work Agent execution.

Use Harness subagents selectively for independent analysis, such as separate product, supplier, and logistics evidence gathering. Keep all business writes and approvals on the parent task's Uouo.Work-authorized path. An analysis child cannot gain broader tenant access or independently submit a purchase, send a message, or start a workflow.

### Supply Chain Copilot as one scenario

Supply Chain Copilot should appear as a composed business workspace or role, not as a new independent ERP integration. The AgentNine screenshots are a product-organization reference: task entry, business-area navigation, enterprise knowledge, and a business dashboard. They support considering domain-oriented entry points, but do not establish technical capabilities or results in Uouo.Work.

The scenario can combine existing product and partner records, supplier relationships, messages and groups, meetings/schedules, workflows, Odoo connector operations, and the supply-chain facts/rules already present in Uouo.Work. A representative task is to assess a replenishment risk, cite each source and observation time, identify missing or conflicting facts, produce a recommendation, prepare the existing procurement/RFQ path, obtain the required approvals, and report the real external receipt and follow-up status.

Keep deterministic replenishment calculations and fact reconciliation in Uouo.Work domain services. Harness interprets user intent, asks for missing constraints, selects relevant Skills, coordinates independent read-only analysis, explains alternatives, and shepherds the user through the existing approval and result loop. It must not invent demand, in-transit stock, lead time, MOQ, supplier price, or a completed purchase order.

### Verified gaps to address

| Gap | Code evidence | Required product work |
|---|---|---|
| Skill actions are not uniformly executable in Harness | Harness loads tenant Skills, exposes the four server-approved direct read capabilities, and hands business goals to Uouo.Work Tasks; Skill metadata alone does not authorize execution | Keep direct execution capability-specific; route other actions through the existing Uouo.Work Task/Plan/Run/Step path |
| Harness task lifecycle projection is partial | The connector creates draft Tasks across eight domains, continues them on explicit user request, and reads Task/Plan/Run summaries plus structured outcomes and ERP receipts; generic task status now exposes a safe pending approval scope (`plan` or `action`) without request or approver details | Keep approval and action confirmation in Uouo.Work; verify pending/approved/running/succeeded/failed/unknown projection and stable task identity across reconnects; link users to the authoritative approval request in Uouo.Work |
| Product-system model of Agent versus Expert | Uouo.Work Expert catalog items are instruction/capability bundles, not autonomous concurrent agents; internal child delegation is limited/read-only | Use Harness presets/subagents for stronger orchestration; retain Uouo.Work Expert/Skill content as domain instructions, not as an assumed remote Agent protocol |
| Supply-chain fact completeness | Harness can create a task-linked replenishment analysis record and read task-linked replenishment/transfer/procurement facts and proposal results; demand, in-transit, and supplier-term coverage is not proven across real systems | Reuse approved Uouo.Work source adapters and rules; keep recommendations blocked when critical facts are missing, stale, synthetic, or conflicting |
| Procurement action bridge | Harness can request eligible procurement submission or reconciliation through Uouo.Work after approval and verified draft preparation; manual receipt reporting creates a pending evidence review | Validate the path against tenant-backed RFQ, supplier, quote, currency/unit, decision revision, approval, external response, and readback evidence; do not create a parallel procurement lifecycle |
| End-to-end result projection | Uouo.Work owns task/run, workflow, ERP receipts, and manual evidence review; Harness reads bounded task summaries and structured outcomes/receipts | Verify each authoritative state and receipt projection across reload/reconnect; link users to Uouo.Work for approval and evidence review; distinguish pending review, verified, rejected, failed, and unknown |

The current supply-chain work already includes a domain connector contract, Odoo inventory read adapter, mapped CSV adapter, replenishment logic, conflict detection, and parts of Task/Workflow association. Some CSV and multi-source paths remain configuration/demo-level rather than production tenant integrations. The proposal is to complete those seams and connect them to Harness, not replace the supply-chain work with another agent package.

### Delivery sequence

| Phase | Deliverable | Acceptance evidence |
|---|---|---|
| 0. Inherit and map | Inventory each published Skill and Capability, current executable path, confirmation policy, and owner across all required business domains | A traceable matrix distinguishes directly executable, task-handoff, unavailable, and not applicable; no Skill text is treated as authority |
| 1. Business task bridge | Harness can hand a scoped business goal to existing Uouo.Work Task/Plan/Run/Step and display its task reference and state | A read-only multi-domain task and one confirmation-required operation complete through existing Uouo.Work handlers; rejected permissions stop before execution |
| 2. Lifecycle and evidence | Return approval requests, pause/resume, cancellations, receipts, and unknown outcomes to Harness | Reload/reconnect preserves task identity; approvals bind exact action and version; external unknown outcomes are reconciled before retry |
| 3. Supply Chain Copilot pilot | Compose existing product, supplier, inventory, planning, workflow, and procurement capabilities under a Harness role preset | On an approved tenant, produce source-linked recommendation; missing/conflicting facts block unsafe quantities; approved actions use existing RFQ/ERP path and read back status |
| 4. Sales and Production roles | Reuse the same connector and lifecycle bridge with role-specific Skills and permissions | Role changes do not create duplicate business APIs; each listed domain has a verified path or visible limitation |
| 5. Operational rollout | Add business-area workbench views, usage/effectiveness metrics, and admin policy management where needed | Admins can see enabled Skill/Capability versions, owners, grants, task results, approvals, and failures per tenant |

All seven required domains belong in the capability map from phase 0. Phases sequence validated end-to-end examples and write enablement; they do not defer the domains out of product scope.

### Preconditions and governance

- Uouo.Work service APIs must expose a supported way to create/continue a business Task and retrieve its Run, approval state, and receipt state without bypassing existing authorization. The generic Harness status response provides task/plan/run status, a safe pending approval scope, and a Task link; it does not project approval request content or approver identity.
- The user and tenant identity must be derived from the authenticated Harness session; clients and models cannot submit actor, tenant, room, connector credentials, or unrestricted object IDs as authority.
- Each bridged action needs a server-owned Capability descriptor, permission, object scope, side-effect class, confirmation rule, version check, idempotency behavior, audit record, and result verifier.
- Existing Uouo.Work confirmation UI must remain authoritative for protected writes unless an equivalent trusted approval interaction is explicitly implemented and audited end-to-end.
- Tenant-published Skills need ownership, version pinning, capability dependencies, deactivation status, and safe update behavior in active Harness Sessions.
- Production supply-chain use needs customer-approved data sources, SKU/site/warehouse and UOM mapping, demand/in-transit/lead-time/MOQ coverage, freshness rules, and conflict resolution ownership.
- The customer must define data retention, residency, confidentiality class, authorized roles, approval thresholds, rate limits, operational support, and rollback/disable procedures.

### Measures

Measure end-to-end business outcomes rather than model turns: time from request to verified business result, share of recommendations backed by source records and fresh facts, missing-data block accuracy, user edits/approval rate, action success/readback rate, duplicate side-effect rate, unresolved unknown outcomes, and human effort saved. Establish customer baselines before setting numeric targets.

## Alternatives considered

**Rebuild each Uouo.Work business integration as Harness MCP tools.** This duplicates Capability schemas, permissions, workflows, connectors, and maintenance. Use a Harness MCP endpoint only as a transport for the existing Uouo.Work business authority when it reuses the same authorization and confirmation path; do not create a second implementation of the business operation.

**Keep Harness read-only and make users switch back to the internal Agent for every action.** This preserves safety but breaks the Copilot task experience and strands the Harness Agent's plan. Prefer a scoped task handoff that continues through existing Uouo.Work Task/Run services and returns approvals and results to Harness.

**Let Harness invoke every Skill Capability directly.** Skill instructions and catalog metadata do not grant execution authority. Direct model calls to all write handlers would bypass Uouo.Work's plan, approval, and result lifecycle. Route protected actions through the existing business task executor.

**Replace the current Harness integration or Uouo.Work business engine with a new orchestration framework.** Both sides already have reusable runtime and domain capabilities. Add only the missing task lifecycle adapter, typed result projection, and verified scenario-specific domain gaps.

## Acceptance criteria

- The product plan treats schedule, meetings, messages, groups, workflows, products, and customer/supplier/partner records as one required Uouo.Work integration scope.
- The plan identifies existing Uouo.Work Skills, Capabilities, Task/Plan/Run/Step, approvals, connectors, and supply-chain modules as inherited assets rather than targets for reimplementation.
- Harness role presets improve Agent planning and coordination while Uouo.Work remains authoritative for business access and side effects.
- A protected business action initiated from Harness executes through the existing Uouo.Work confirmation and run path, and its authoritative result returns to the same Harness task.
- Supply Chain Copilot demonstrates a traceable recommendation and an existing governed procurement path; missing business facts cannot produce a fabricated quantity or success claim.
- Unsupported, unauthorized, stale, failed, or unknown capabilities are visible as such and never appear completed from model narration alone.

## Risks

The current Uouo.Work Harness bridge does not expose the breadth of its internal business Capability runtime. The task handoff and status projection are required product work; this proposal does not claim that writes already work from Harness.

The current Odoo supply-chain adapter does not establish complete real customer data coverage for demand, in-transit supply, supplier terms, or all inventory units. A strong Harness model cannot compensate for unavailable or untrusted facts.

Two task records can diverge if Harness and Uouo.Work both own business execution. Keep Harness Session as the Agent conversation record and Uouo.Work Task/Run/Workflow/ERP as the authoritative business execution record; link them with stable references and idempotency keys.

Rich Skill text can induce a model to attempt an unavailable operation. Runtime enforcement must follow server-side executable catalog and per-call authorization, never instructions alone.
