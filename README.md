# Identity Center Creds Manager

**An AWS credentials kill switch for AI agents.** A small desktop app that lets you switch AWS IAM
Identity Center permission sets on and off in your local shared credentials file (`~/.aws/credentials`).

It is built for the situation where you hand AWS access to a tool you do not fully control (an AI
assistant using the AWS MCP server, a coding agent, a script) and you want a simple, visible kill switch:

- Want the assistant to use `ReadOnly` in the dev account? Switch it on.
- Need to give it `AdministratorAccess` for ten minutes? Switch that on.
- Done for the day? **Switch off all**: the profiles disappear from the file.

Switched-on profiles are refreshed automatically before they expire, for as long as your Identity Center
session lasts. Profiles you maintain by hand are never touched.

![Switching a permission set on adds it to ~/.aws/credentials; "Switch off all" removes every managed profile and leaves hand-written ones alone](docs/images/demo.gif)

<sub>Demo with fictional accounts.</sub>

## Download

Get the installer for your platform from the **[latest release](../../releases/latest)**:

| Platform                 | Installer                                                                                                               |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| Windows 10/11 (x64)      | [IdentityCenterCredsManager-Setup-x64.exe](../../releases/latest/download/IdentityCenterCredsManager-Setup-x64.exe)     |
| Windows 11 on Arm        | [IdentityCenterCredsManager-Setup-arm64.exe](../../releases/latest/download/IdentityCenterCredsManager-Setup-arm64.exe) |
| macOS, Apple silicon     | [IdentityCenterCredsManager-arm64.dmg](../../releases/latest/download/IdentityCenterCredsManager-arm64.dmg)             |
| macOS, Intel             | [IdentityCenterCredsManager-x64.dmg](../../releases/latest/download/IdentityCenterCredsManager-x64.dmg)                 |
| Linux (AppImage, x86_64) | [IdentityCenterCredsManager-x86_64.AppImage](../../releases/latest/download/IdentityCenterCredsManager-x86_64.AppImage) |
| Debian / Ubuntu (amd64)  | [identity-center-creds-manager_amd64.deb](../../releases/latest/download/identity-center-creds-manager_amd64.deb)       |

Older versions are on the [releases page](../../releases). Every release includes `SHA256SUMS.txt`
and a build provenance attestation so you can verify what you downloaded. The builds are not code-signed
yet, so Windows and macOS will warn the first time you open them: the
**[installation guide](docs/INSTALL.md)** explains how to verify the download and get past that warning
on each platform.

## Features

- Several Identity Centers at once (different organisations, customers, governance accounts).
- Sign in through the browser using the OAuth device flow. The sign-in link can be copied, so you can
  approve it in whichever browser or browser profile holds the right session.
- Lists every account and permission set you have access to, with search, an "only switched on" filter and
  collapsible accounts.
- One switch per permission set. Profile names come from a template (`{account}-{role}` by default) and can
  be renamed per role, e.g. `[claude-dev-readonly]`, and copied with one click.
- Automatic renewal of role credentials and of the Identity Center access token (refresh token).
- Lives in the system tray; the tray icon turns orange while any credentials are in the file.
- Optionally switches every profile off when the app quits (on by default).
- If you delete a managed profile from the file by hand, the app treats it as switched off.
- Tells you when a new version is published on GitHub. It never downloads or installs anything by itself.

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

## Make the switch the only way in

The app controls one door: the profiles it writes to the credentials file. The AWS SDKs and CLI look for
credentials in many other places, and an agent that can run commands on your machine can use any of
them. For the switch to mean something, make sure the agent finds nothing else:

- **Environment variables.** No `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` / `AWS_SESSION_TOKEN` in the
  agent's environment, and `AWS_PROFILE` only pointing at a profile managed by this app.
- **Long-lived keys.** No IAM user access keys in `~/.aws/credentials` (including `[default]`). If you need
  them, keep them in a different file or a secrets manager.
- **Other sign-in sessions.** Profiles in `~/.aws/config` using `sso_session` / `sso_start_url` can still be
  used after `aws sso login`, because the CLI caches a token in `~/.aws/sso/cache` that any process running
  as you can use to get new credentials. The same applies to `aws login` sessions and `credential_process`
  entries. Run `aws sso logout` (and avoid those profiles) while an agent is working. This app does **not**
  write to those caches: its own Identity Center session is kept encrypted in its own store.
- **Machine roles.** On EC2, ECS, or similar, the instance or task role is always available through
  the metadata endpoint.
- **Everything switched on is visible.** A tool that reads the credentials file sees every profile that is
  switched on, not only the one in `AWS_PROFILE`. Switch on only what you are comfortable handing out.

A quick check from the agent's point of view: `aws configure list-profiles` and
`aws sts get-caller-identity --profile <name>` should only succeed for profiles you switched on.

## Security model

| Concern                              | How it is handled                                                                                                                                                                                                                                                         |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Your hand-written credentials        | Never modified: only sections with the `managed-by` marker are touched; name clashes are reported instead of overwritten. Every change re-reads the file, so edits you make meanwhile are preserved.                                                                      |
| Partially written files              | Writes go to a temporary file (owner-only permissions), are flushed to disk and atomically renamed over the original. Symlinks are followed.                                                                                                                              |
| Identity Center tokens               | Kept in the main process only, persisted encrypted with Electron `safeStorage` (DPAPI on Windows, Keychain on macOS, libsecret/KWallet on Linux). If no OS keychain is available (e.g. Linux `basic_text`), they are kept in memory only and never written in plain text. |
| The UI                               | The renderer is sandboxed with context isolation and no Node.js access, served from a custom `app://` origin with a strict Content-Security-Policy. It receives metadata only: no token or key ever reaches it.                                                           |
| IPC                                  | A fixed set of functions exposed through `contextBridge`; every call checks the sender frame and validates its arguments in the main process.                                                                                                                             |
| Navigation and external links        | All navigation, pop-ups and `<webview>` are blocked. The only external URLs ever opened are the AWS device sign-in page (after checking it is an `https` AWS domain) and this project's GitHub releases page.                                                             |
| Update notice                        | The main process asks the GitHub API for the latest release at start-up and every 6 hours, without cookies or any account data, and only reads the version number from the answer. Nothing is downloaded or installed. It can be turned off in Settings.                  |
| The Electron binary                  | Packaged with [fuses](https://www.electronjs.org/docs/latest/tutorial/fuses): no `ELECTRON_RUN_AS_NODE`, no `NODE_OPTIONS`, no inspector flags, ASAR integrity validation, ASAR-only loading.                                                                             |
| Leftovers after a crash              | On start, managed sections that are not switched on are removed.                                                                                                                                                                                                          |
| Two instances fighting over the file | A single-instance lock is enforced.                                                                                                                                                                                                                                       |

**What switching off does _not_ do.** Role credentials issued by AWS are valid until they expire, even after
they are removed from the file (and even after signing out). Anything that already read them (a process
that cached them, a copy pasted elsewhere) can keep using them until then. To keep that window small,
use short session durations on your permission sets for this kind of usage, and treat "switch off" as
"stop handing out credentials", not as "revoke".

See [SECURITY.md](SECURITY.md) for how to report a vulnerability.

## Installation

See the **[installation guide](docs/INSTALL.md)** for step-by-step instructions on Windows, macOS and
Linux, verifying downloads, uninstalling and building from source.

## Using it

1. **Add Identity Center**: give it a name, your AWS access portal URL (e.g.
   `https://d-1234567890.awsapps.com/start` or `https://ssoins-….portal.eu-west-1.app.aws`) and the region
   where Identity Center lives. If sign-in fails because the URL or region is wrong, the app says so; fix it
   with **Edit**.
2. Approve the sign-in in the browser tab that opens (check that the code matches). Use **Copy link** to
   approve it in a different browser or profile.
3. Switch permission sets on and off. Click a profile name (while it is off) to rename it, or the copy
   button next to it to copy it. Collapse accounts you don't need to see.
4. Closing the window keeps the app in the tray so credentials keep being renewed. Use **Quit** in the tray
   menu to exit.

Settings: whether to switch everything off on quit, the profile name template (`{account}`,
`{accountId}`, `{role}`, `{ic}`) and whether to be told about new versions.

When a new version is out, a bar at the top and a link in the status bar take you to its GitHub release;
download the installer and run it over the current one. Identity Centers, profiles and sign-ins are kept. The credentials file location follows `AWS_SHARED_CREDENTIALS_FILE`
like the AWS CLI does.

## Related projects

- [Leapp](https://github.com/Noovolari/leapp) pioneered the desktop "start / stop session" approach to
  cloud credentials and supports more providers and auth methods. Its company shut down in 2024 and the
  project now continues through community forks such as
  [freeleapp](https://github.com/kannanr/freeleapp). This app is narrower on purpose: Identity Center only,
  a small codebase you can audit, and a design centred on limiting what automated tools can reach.
- [aws-sso-cli](https://github.com/synfinatic/aws-sso-cli), [Granted](https://github.com/common-fate/granted)
  and [yawsso](https://github.com/victorskl/yawsso) are command-line tools for working with Identity Center
  profiles. They are a better fit if you mainly want fast role switching in a terminal.

## Development

Requirements: Node.js 24+ (the version Electron bundles; `.nvmrc` pins it for nvm users).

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

Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md) for the setup, the branch flow and the
security invariants every change must keep.

## Support the project

Identity Center Creds Manager is free and open source. If it is useful to you, you can
[buy me a coffee](https://buymeacoffee.com/remagdoku): it helps pay for code signing certificates (so
Windows and macOS stop warning at install time) and for the time to build what comes next.

## License

[MIT](LICENSE)
