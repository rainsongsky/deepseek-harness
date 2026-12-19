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

Load this client plugin with the Uouo Work account Host service, sidebar shell, and Conversation shell. It injects `remote.uouoworkAccount` for account operations and `remote.session` for initializing the default model after sign-in. It registers the tenant selector and account menu in the application topbar while `uouoworkAccount/watch` access is available. The tenant menu shows active memberships with their slug and the signed-in user's role, uses Uouo Work's four-color avatar sequence, and shows Admin portal only for owners; opening it selects that tenant before navigating to `/organization-admin/overview`. The Agent tenant menu also offers Create enterprise and Join enterprise; both open Office mode, where the user completes the operation. The Office and Agent tenant menus use the same width and height limit. The account menu shows the signed-in name and email plus the Host-confirmed account session state. It distinguishes account loading, signed out, authorization pending, connected, unavailable, and failed states; it does not report platform presence. Account load and operation errors appear inside the account menu without changing topbar height. The avatar displays the current Matrix profile photo through the authenticated Uouo Work Harness API, with the account initial as a fallback when no photo exists or the service is unavailable. A camera affordance appears only on hover or keyboard focus; selecting the avatar opens the image picker. The Client encodes PNG, JPEG, or WebP selections as a bounded centered square and sends them to the Host, which updates the shared Matrix profile shown in both Uouo Work and Harness. Removing the photo clears that shared profile. Legacy Harness-local photo overrides are ignored and removed so they cannot hide the shared profile photo. The blank-session home and expanded sidebar share the uouo.work mark and wordmark. Selecting a tenant updates the Host default used for new Harness Sessions. Harness Sessions remain the Agent task history; this package does not read or change Uouo Work Agent history.

Selecting Sign in from the signed-out account menu immediately asks the Host to create a PKCE authorization request. While an attempt is active, the menu opens its progress dialog instead of starting a duplicate attempt. A browser client opens the returned authorize URL in a new tab with opener access removed; Desktop delegates navigation to its isolated Uouo Work authorization view. The sign-in dialog remains available for progress, cancellation, and manually reopening the authorization page. A Uouo Work browser session alone does not sign Harness in: the user must complete authorization and the Host must exchange the returned code. The Host stores the Platform grant in its credential provider and restores it at startup until expiry or revocation; signing out removes it. No bearer token or PKCE verifier is sent to the Client.

Ordinary Web sign-in leaves tenant selection to the Uouo Work authorization page. For an Agent launch containing `tenant_id`, the Client waits for Host membership refresh, verifies the requested tenant is active, then selects it. The Web client shows a blocking sign-in dialog over the workspace until the Host account stream confirms a signed-in Uouo Work account. Signing out or losing the confirmed account state blocks the workspace again. Failed attempts show the Host's safe failure detail or stable error code. The existing DSH launch token and Cookie remain the first Web Host access check; the Uouo dialog runs after the authenticated application loads.

Sign-out uses the Desktop bridge when available, which owns Host sign-out and isolated browser-partition cleanup. Web clients call the `uouoworkAccount` Remote logout method and leave the browser's Uouo Work login session intact. The Office-mode action opens the isolated Desktop window or navigates the current browser tab to Uouo Work.

English and Chinese copy is owned by the `uouowork.account` locale namespace.

On touch devices and narrow topbar layouts, the mode choices show icons only to keep the topbar on one line. The tenant name, `uouo.work` brand, and tenant-menu arrow remain visible on mobile.

The application topbar places the tenant selector and Office mode / Agent mode switch on the left, with search, New Session, and the circular account entry on the right. The switch uses a briefcase for Office mode and sparkles for Agent mode. The account entry opens a right-aligned profile card over a blurred page mask. The card shows the signed-in identity and Host account session state, formats a username without a homeserver as `@username:uouo.work`, and opens adjacent, viewport-aware menus from the language and theme rows. Messages opens `/messages`, Settings opens `/settings/profile`, the profile entry opens the profile settings page, and the admin entry opens `/organization-admin/overview` in the signed-in account's Uouo Work origin. The source product presents the profile card as a modal without a direct route, so Harness uses its profile settings page. Help shows the source product's instruction to contact the organization administrator. Browser clients open these pages in a new tab; Desktop uses its isolated Uouo Work Office window. In Web, the Uouo Work Agent action navigates the current browser tab to the configured Harness URL with the selected tenant. Harness checks that tenant through the signed-in Uouo Work account before selecting it. The handoff carries no Host login token, and the normal Host authentication gate still applies. Language and theme choices still update the local locale or theme immediately and sync supported values to Uouo Work's account preferences: English and Chinese, and the system, light, and dark theme modes. Other local locales or themes remain local. Saved Uouo Work preferences are read after sign-in and when the menu opens. A sync failure keeps the local choice and appears in the menu. Tenant selection changes the default tenant captured by new Harness Sessions.

<a id="model-experience"></a>
## Model Experience

Indirectly, through tenant selection, new Sessions receive the Uouo tenant binding used by the Host model service.

#### KV Cache effect

Tenant selection adds no prompt prefix or cache-specific fields.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Browser sign-out leaves the browser's Uouo Work login session intact.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
