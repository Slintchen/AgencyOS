# Minimal HTTP client example

**English** | [简体中文](README.zh-CN.md) · [Tutorial](../../docs/client-development.md)

Node.js 22+; no additional packages. Start the platform API first, then run from the repository root:

```powershell
node examples/client/demo.mjs --public
```

This reads health and the OpenAPI route index only. For a different endpoint:

```powershell
$env:API_BASE = 'http://127.0.0.1:3001/api/v1'
node examples/client/demo.mjs --public
```

To test authentication with an account you own:

```powershell
$env:AGENCY_EMAIL = Read-Host 'Account email'
$env:AGENCY_PASSWORD = Read-Host 'Password' -MaskInput
try { node examples/client/demo.mjs }
finally { Remove-Item Env:AGENCY_EMAIL, Env:AGENCY_PASSWORD }
```

The authenticated demo signs in, reads the role and visible CoC card count, then revokes its session. It does not create cards, join games or send messages. It does create/revoke a login session. The default API is port 3001, not a developer's temporary preview port.

`client.mjs` exports `AgencyClient` and `AgencyError`. Requests support JSON, FormData, cancellation and explicit text/byte responses. The caller handles authorization UI, version conflicts, storage, polling and exact-request retries. This is an educational transport, not a production SDK; use a platform secure store and an appropriate timeout policy in a shipped client. Original example code is under the [MIT License](../LICENSE), separate from the repository's AGPL.
