---
description: "Show the uouo.work account, tenant, and Desktop mode controls."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-uouowork-account

English | [中文](README.zh.md)

## Summary

Provide a single uouo.work account entry for the Agent workspace, tenant selection, profile photos, Uouo Work account pages, and shared display preferences. The Host restores valid grants from its local credential provider after restart; another authorization is needed after expiry, revocation, or sign-out.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Load this client plugin with the Uouo Work account Host service, sidebar shell, Conversation shell, and Workspace navigation. It injects `remote.uouoworkAccount` for account operations, `remote.session` for initializing the default model after sign-in, `remote.models` for the default-model operation, `sessions` to replace the visible Harness history when the tenant changes, and `uiWorkspace` to clear a main-view Session that the new tenant cannot see. It registers the tenant selector and account menu in the application topbar while `uouoworkAccount/watch` access is available. The tenant menu shows active memberships with their slug and the signed-in user's role, uses Uouo Work's four-color avatar sequence, and shows Admin portal only for owners; opening it selects that tenant before navigating to `/organization-admin/overview`. The Agent tenant menu also offers Create enterprise and Join enterprise; both open Office mode, where the user completes the operation. The Office and Agent tenant menus use the same width and height limit. The account menu shows the signed-in name and email plus the Host-confirmed account session state. It distinguishes account loading, signed out, authorization pending, connected, unavailable, and failed states; it does not report platform presence. Account load and operation errors appear inside the account menu without changing topbar height. The avatar displays the current Matrix profile photo through the authenticated Uouo Work Harness API, with the account initial as a fallback when no photo exists or the service is unavailable. A camera affordance appears only on hover or keyboard focus; selecting the avatar opens the image picker. The Client encodes PNG, JPEG, or WebP selections as a bounded centered square and sends them to the Host, which updates the shared Matrix profile shown in both Uouo Work and Harness. Removing the photo clears that shared profile. Legacy Harness-local photo overrides are ignored and removed so they cannot hide the shared profile photo. The blank-session home and expanded sidebar show a uouo.work Agent wordmark with the same sparkle icon as Agent mode. Selecting a tenant reloads the model catalog, reconciles the Host default selection against the active tenant's available models, and replaces the Harness Session history list with that tenant's bound tasks. When the main-view Session is absent from the refreshed catalog, navigation opens the tenant's blank Session. Top-level Sessions with no conversation events follow the selected tenant; Sessions with conversation events keep their recorded tenant binding. Harness Sessions remain the Agent task history; this package does not read or change Uouo Work Agent history.

After the Agent Client confirms sign-in or switches tenants, it calls `ctx.uiWorkspace.initializeDefaultWorkspace()` for the active Uouo account and tenant. The Host creates or reuses that account-and-tenant-scoped default Workspace; this call creates no Session. Initialization failures use the Workspace notice.

The device icon in the sidebar footer opens Host settings for the signed-in account and active tenant. In a wide sidebar, it aligns to the far right of the Settings row; in the narrow rail, it stacks above Settings to preserve the click target. Host kinds are Cloud and Desktop; Web and Desktop are client platforms. Each client uses its current Host by default, without requiring a registry entry, and remembers its selected linked Host independently. An explicit local Agent selection remains on that Desktop until the user switches to another registered Host there. Returning to the current-device entry clears that client preference. Navigating to a linked Host loads that Host's own Workspace and Session history. Users can rename linked Host entries without changing their addresses. Adding a Host creates a five-minute, single-use account-and-tenant challenge and opens the candidate Host's authorization page in a separate browser page. The candidate Host asks the user to verify their Uouo Work account with its email and password; only a newly issued Harness session for the same account and tenant can consume the challenge. Desktop stays on the device list, and the user selects Switch explicitly. A Web client can switch to a reachable Desktop Host and use its Workspace, task history, and computer operations. A loopback address is usable only by the Desktop running that Host; remote clients need a reachable address.

Selecting Sign in from the signed-out account menu immediately asks the Host to create a PKCE authorization request. While an attempt is active, the menu opens its progress dialog instead of starting a duplicate attempt. A browser client opens the Uouo Work `/login` page in a new tab with opener access removed and the Host-created authorize URL encoded as `return_to`; the development service at `https://dev.uouo.work` uses `https://dev.uouo.work:5174/login`. The login page returns to the original Host authorization request, which completes its callback and resumes the requesting Host. Desktop opens the same login page in its isolated Uouo Work authorization view. The sign-in dialog remains available for progress, cancellation, and manually reopening the authorization page. A Uouo Work browser session alone does not sign Harness in: the user must complete authorization and the Host must exchange the returned code. The Host stores the Platform grant in its credential provider and restores it at startup until expiry or revocation; signing out removes it. No bearer token or PKCE verifier is sent to the Client.

Ordinary Web sign-in leaves tenant selection to the Uouo Work authorization page. For an Agent launch containing `tenant_id`, the Host verifies and persists that tenant during handoff; the returned page URL omits the one-time selection so refresh restores the saved tenant. When the Client applies a tenant selection, it also removes any stale launch tenant from the current URL. During the initial account check, Web keeps the workspace blocked with a neutral spinner. It shows the sign-in dialog after the Host confirms the account is signed out. Signing out or losing the confirmed account state blocks the workspace again. Failed attempts show the Host's safe failure detail or stable error code. The existing DSH launch token and Cookie remain the first Web Host access check; the Uouo dialog runs after the authenticated application loads.

Web sign-out captures the signed-in email, revokes the Harness grant through the account Remote API, then navigates to Uouo Work `/login?dsh_logout=1&email=...`; the Web login gate stays closed during this navigation. Uouo Work consumes the handoff before mounting the app, calls Matrix `/_matrix/client/v3/logout` with its own stored token, and clears its local Matrix and Platform session state. The login page uses the email query to prefill the previous account. This keeps the Matrix credential on the Uouo Work origin and avoids relying on a cross-port cookie. Desktop attempts to end the browser session in its isolated Uouo Work partition, then signs out the Host account and clears that partition before showing `/login?dsh_client=1&email=...` in an isolated view in the main window. A Desktop linked Host delegates sign-out through a main-frame-only operation available to registered Host origins, so it uses the same cleanup and keeps the login page inside Desktop. An unavailable or refused browser logout request is logged and does not block local sign-out. If the login page cannot load, Desktop shows a localized network error and keeps the account signed out. The Office-mode action opens the isolated Desktop window or navigates the current browser tab to Uouo Work.

English and Chinese copy is owned by the `uouowork.account` locale namespace.

On touch devices and narrow topbar layouts, the mode choices show icons only to keep the topbar on one line. The tenant name, `uouo.work` brand, and tenant-menu arrow remain visible on mobile.

The application topbar places the tenant selector and Office mode / Agent mode switch on the left, with search, New Session, and the circular account entry on the right. The switch uses a briefcase for Office mode and sparkles for Agent mode. The account entry opens a right-aligned profile card over a blurred page mask. The card shows the signed-in identity and Host account session state, formats a username without a homeserver as `@username:uouo.work`, and opens adjacent, viewport-aware menus from the language and theme rows. Messages opens `/messages`, Settings opens `/settings/profile`, the profile entry opens the profile settings page, and the admin entry opens `/organization-admin/overview` in the signed-in account's Uouo Work origin. The source product presents the profile card as a modal without a direct route, so Harness uses its profile settings page. Help shows the source product's instruction to contact the organization administrator. Browser clients open these pages in a new tab; Desktop opens its isolated Uouo Work Office view in the current main window, including from a linked Host Agent. Topbar search opens the authenticated search dialog in that window on Desktop, while Web uses the embedded Spotlight page in the current browser session. In Web, the Uouo Work Agent action navigates the current browser tab to the configured Harness URL with the selected tenant. Harness checks that tenant through the signed-in Uouo Work account before selecting it. The handoff carries no Host login token, and the normal Host authentication gate still applies. Language and theme choices still update the local locale or theme immediately and sync supported values to Uouo Work's account preferences: English and Chinese, and the system, light, and dark theme modes. Other local locales or themes remain local. Saved Uouo Work preferences are read after sign-in and when the menu opens. A sync failure keeps the local choice and appears in the menu. Tenant selection changes the default tenant captured by new Harness Sessions.

<a id="model-experience"></a>
## Model Experience

Indirectly, through tenant selection: the Host reloads the model catalog and reconciles the default against the active tenant; empty top-level Sessions follow that tenant, while Sessions with conversation events keep their recorded binding.

#### KV Cache effect

Tenant selection adds no prompt prefix or cache-specific fields.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Web sign-out requires the configured Uouo Work origin to be reachable after the Harness grant is revoked so its own page can clear the Matrix and Platform browser session.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
