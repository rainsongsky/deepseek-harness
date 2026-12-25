---
kind: upgrade-guide
description: "Remote browser cookies use a new signing key and verified account principal, so existing browser logins expire and must be issued again."
---

# Browser accounts require a fresh login

English | [中文](guide.zh.md)

## Change

Remote browser cookies now carry a Host-verified principal so each Uouo Work user gets separate account, tenant, Workspace, and Session access. The Host rotates the legacy Remote signing key record when it first loads the new format. Cookies issued by the old key, including owner QR or pairing logins, no longer authenticate after that rotation.

User Workspaces are stored under a deterministic directory for the verified Uouo Work origin, user ID, and selected tenant. Older Workspace registrations without tenant ownership remain on disk but are not exposed to tenant-scoped users; no tenant is inferred from their path. Create or select a directory inside the current tenant's Workspace root.

Tenant-scoped Remote plugin calls now require the signed user and active tenant scope. Settings, credentials, speech selection and preparation cancellation, schedules, Sessions, and Workspaces follow that scope; calls that name a Session or Workspace also require access to that resource. Host-wide plugin installation and updates, arbitrary Host file access, directory picking, terminal control, global command execution, and deployment-default model initialization remain owner-only.

## Migration

1. After upgrading, reload the browser page. If it returns to the sign-in page, start a new Uouo Work login. For an owner-only browser, request a fresh QR or pairing login.
2. Confirm the page opens and shows the intended Uouo Work account. Each browser must complete its own login; an existing Host-owner login does not select a Uouo Work user account.
3. Select the intended tenant before using account settings, credentials, speech preferences or preparation cancellation, schedules, Sessions, or Workspaces. Host-wide plugin management and local machine controls require the Host owner.
