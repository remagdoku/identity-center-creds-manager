# Identity Center Creds Manager

A small desktop app that lets you **switch AWS IAM Identity Center permission sets on and off** in your
local shared credentials file (`~/.aws/credentials`).

It is built for the situation where you hand AWS access to a tool you do not fully control (an AI
assistant using the AWS MCP server, a script, a CLI) and you want a simple, visible kill switch:

- Want the assistant to use `ReadOnly` in the dev account? Switch it on.
- Need to give it `AdministratorAccess` for ten minutes? Switch that on.
- Done for the day? **Switch off all**: the profiles disappear from the file.

Switched-on profiles are refreshed automatically before they expire, for as long as your Identity Center
session lasts. Profiles you maintain by hand are never touched.

![Toggle icon](build/icon.png)

## Features

- Several Identity Centers at once (different organisations, customers, governance accounts).
- Sign in through the browser using the OAuth device flow. The sign-in link can be copied, so you can
  approve it in whichever browser or browser profile holds the right session.
- Lists every account and permission set you have access to, with search and an "only switched on" filter.
- One switch per permission set. Profile names come from a template (`{account}-{role}` by default) and can
  be renamed per role, e.g. `[claude-dev-readonly]`.
- Automatic renewal of role credentials and of the Identity Center access token (refresh token).
- Lives in the system tray; the tray icon turns orange while any credentials are in the file.
- Optionally switches every profile off when the app quits (on by default).
- If you delete a managed profile from the file by hand, the app treats it as switched off.

## How it works

```
 ┌──────────────┐  device flow   ┌───────────────────────┐
 │   Browser    │◀──────────────▶│ IAM Identity Center   │
 └──────────────┘                │ (OIDC + portal APIs)  │
                                 └──────────▲────────────┘
                                            │ ListAccounts / ListAccountRoles /
                                            │ GetRoleCredentials (bearer token)
 ┌──────────────────────────────────────────┴────────────┐
 │ Main process                                          │
 │  CredentialsManager ── SecretStore (OS keychain)      │
 │        │                                              │
 │        └── CredentialsStore ──▶ ~/.aws/credentials    │
 └──────────────▲────────────────────────────────────────┘
                │ typed, validated IPC (no secrets cross it)
 ┌──────────────┴──────────────┐
 │ Renderer (React, sandboxed) │
 └─────────────────────────────┘
```

Each switched-on permission set becomes a section like this:

```ini
[acme-dev-ReadOnlyAccess]
# managed-by: identity-center-creds-manager | account 111122223333 | role ReadOnlyAccess | expires 2026-11-28T19:42:00.000Z
aws_access_key_id = ASIA...
aws_secret_access_key = ...
aws_session_token = ...
```

The `# managed-by` marker is how the app recognises its own sections. It only ever edits or removes
sections that carry it, and it refuses to write a profile whose name is already used by a section you
created yourself.

Point any tool at a profile with the usual mechanisms, for example:

```json
{
  "mcpServers": {
    "aws": {
      "command": "uvx",
      "args": ["awslabs.aws-api-mcp-server@latest"],
      "env": { "AWS_PROFILE": "acme-dev-ReadOnlyAccess", "AWS_REGION": "eu-west-1" }
    }
  }
}
```

When the profile is switched off, the tool simply stops finding credentials for it.

## Security model

| Concern                              | How it is handled                                                                                                                                                                                                                                                         |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Your hand-written credentials        | Never modified: only sections with the `managed-by` marker are touched; name clashes are reported instead of overwritten. Every change re-reads the file, so edits you make meanwhile are preserved.                                                                      |
| Partially written files              | Writes go to a temporary file (owner-only permissions), are flushed to disk and atomically renamed over the original. Symlinks are followed.                                                                                                                              |
| Identity Center tokens               | Kept in the main process only, persisted encrypted with Electron `safeStorage` (DPAPI on Windows, Keychain on macOS, libsecret/KWallet on Linux). If no OS keychain is available (e.g. Linux `basic_text`), they are kept in memory only and never written in plain text. |
| The UI                               | The renderer is sandboxed with context isolation and no Node.js access, served from a custom `app://` origin with a strict Content-Security-Policy. It receives metadata only: no token or key ever reaches it.                                                           |
| IPC                                  | A fixed set of functions exposed through `contextBridge`; every call checks the sender frame and validates its arguments in the main process.                                                                                                                             |
| Navigation and external links        | All navigation, pop-ups and `<webview>` are blocked; the only external URL ever opened is the AWS device sign-in page, after checking it is an `https` AWS domain.                                                                                                        |
| The Electron binary                  | Packaged with [fuses](https://www.electronjs.org/docs/latest/tutorial/fuses): no `ELECTRON_RUN_AS_NODE`, no `NODE_OPTIONS`, no inspector flags, ASAR integrity validation, ASAR-only loading.                                                                             |
| Leftovers after a crash              | On start, managed sections that are not switched on are removed.                                                                                                                                                                                                          |
| Two instances fighting over the file | A single-instance lock is enforced.                                                                                                                                                                                                                                       |

**What switching off does _not_ do.** Role credentials issued by AWS are valid until they expire, even after
they are removed from the file (and even after signing out). Anything that already read them (a process
that cached them, a copy pasted elsewhere) can keep using them until then. To keep that window small,
use short session durations on your permission sets for this kind of usage, and treat "switch off" as
"stop handing out credentials", not as "revoke".

See [SECURITY.md](SECURITY.md) for how to report a vulnerability.

## Installing

Download the installer for your platform from the releases page, or build it yourself:

```bash
npm ci
npm run package        # current platform; or package:win / package:mac / package:linux
```

Installers are written to `dist/`. Builds are not code-signed unless you configure signing for
electron-builder, so Windows SmartScreen and macOS Gatekeeper will warn on first launch.

## Using it

1. **Add Identity Center**: give it a name, your AWS access portal URL (e.g.
   `https://d-1234567890.awsapps.com/start` or `https://ssoins-….portal.eu-west-1.app.aws`) and the region
   where Identity Center lives.
2. Approve the sign-in in the browser tab that opens (check that the code matches). Use **Copy link** to
   approve it in a different browser or profile.
3. Switch permission sets on and off. Click a profile name (while it is off) to rename it.
4. Closing the window keeps the app in the tray so credentials keep being renewed. Use **Quit** in the tray
   menu to exit.

Settings: whether to switch everything off on quit, and the profile name template (`{account}`,
`{accountId}`, `{role}`, `{ic}`). The credentials file location follows `AWS_SHARED_CREDENTIALS_FILE`
like the AWS CLI does.

## Development

Requirements: Node.js 22+.

```bash
npm ci
npm run dev        # run with hot reload
npm test           # unit and integration tests (vitest)
npm run lint
npm run typecheck
npm run build      # typecheck + production bundles in out/
```

Project layout:

```
src/
  main/                 Electron main process
    core/               Platform-independent logic (unit tested)
      credentials-file.ts     Format-preserving INI editing of the credentials file
      credentials-store.ts    File I/O for it (atomic writes, path resolution)
      credentials-manager.ts  Application core: sessions, profiles, refresh, reconciliation
      identity-center-client.ts  AWS SSO OIDC / portal API wrapper
      secret-store.ts         Encrypted session persistence
      state-store.ts          Non-secret settings and profile choices (JSON)
      validation.ts           Validation of everything coming from the renderer
    security.ts         Custom protocol, CSP-friendly loading, navigation and permission lockdown
    ipc.ts              IPC handlers
    tray.ts             System tray
    index.ts            App lifecycle
  preload/              contextBridge API exposed to the renderer
  renderer/             React UI
  shared/               Types and channel names shared by main and renderer
```

Contributions are welcome: please keep the security invariants above intact (no secrets in the renderer,
no edits to unmanaged sections) and add tests for changes in `src/main/core`.

## License

[MIT](LICENSE)
