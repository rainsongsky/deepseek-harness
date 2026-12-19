---
description: "Package map for the DeepSeek account family: browser sign-in, the stored account grant, the request authentication that chooses between the account sign-in and the API key for every DeepSeek API request, and the import of DeepSeek website chats."
kind: "package-group"
---

# account/ — DeepSeek account

English | [中文](README.zh.md)

## Summary

The `account/` group owns Host-only DeepSeek and Uouo Work account services. Both save grants in the local credential store; Uouo Work also binds new Sessions to the selected tenant. DeepSeek exposes client-safe state through the `account` Remote namespace; Uouo Work uses `uouoworkAccount` so both services can coexist during migration. Neither Remote API exposes credentials. Desktop and single-operator Web profiles mount Uouo Work and do not load the DeepSeek Account login or model route; a shared Web Host still has one owner account and tenant.

## Table of Contents

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

-----

<a id="packages"></a>
## Packages

These packages provide account features, DeepSeek request authentication, and Uouo Work tenant integration, and import chats a user exported from the DeepSeek website; their READMEs cover day-to-day use, and the subsystem reference owns the exhaustive contracts.

| Package | Role | ctx key |
|---|---|---|
| [`deepseek-account/`](deepseek-account/README.md) | Browser sign-in, the stored grant, Platform profile, balance, and notification reads, and Host-only request credentials for allowed destinations | `ctx.deepseekAccount` |
| [`deepseek-auth/`](deepseek-auth/README.md) | Request authentication for every DeepSeek API consumer: orders the API key and the account sign-in by billing, binds each to its deployment, and releases request headers | `ctx.deepseekAuth` |
| [`uouowork-account/`](uouowork-account/README.md) | Uouo Work browser sign-in, stored Platform grant, tenant selection, and tenant-scoped model catalog and completion calls | `ctx.uouoAccount` |
| [`deepseek-chat-import/`](deepseek-chat-import/README.md) | Import of DeepSeek website chats from General settings, from the signed-in account or an uploaded export, stored as Sessions in a chosen Workspace | `ctx.deepseekChatImport` |

-----

<a id="related-documentation"></a>
## Related documentation

Start with the subsystem reference for the account contracts, then the credential store the grant lives in.

- [Account subsystem reference](../../docs/subsystems/account.md) — sign-in state, request credentials, the Platform session projection, and the generated Cordis surface.
- [Credentials subsystem reference](../../docs/subsystems/credentials.md) — the credential records the grant is stored in.
- [Capability seams](../../docs/capability-seams.md) — the Service Definition / Service Provider / Consumer split this family follows.
- [Generated configuration catalog](../../docs/config-catalog.md#deepseek-aidsh-deepseek-account) — every accepted field of the account service.

<a id="dev-note"></a>
## Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
