# Security policy

This application handles AWS credentials, so security reports are taken seriously.

## Reporting a vulnerability

Please **do not open a public issue**. Use GitHub's private vulnerability reporting
("Security" tab → "Report a vulnerability") with:

- a description of the issue and its impact,
- steps to reproduce or a proof of concept,
- the version and operating system you used.

You should receive an acknowledgement within a few days. Please give maintainers a reasonable amount of
time to release a fix before disclosing the issue publicly.

## Scope

In scope, for example:

- credentials or tokens leaking to the renderer, logs, disk in plain text or any network destination other
  than AWS (the only other request the app makes is the GitHub "latest release" check),
- modification or deletion of credentials-file sections not created by the app,
- ways for web content to execute code or call IPC handlers,
- weaknesses in how the packaged binary is hardened.

Out of scope:

- the inherent fact that role credentials remain valid until they expire after being removed from the file
  (documented in the README),
- access through credential sources the app does not manage (environment variables, long-lived keys, other
  sign-in caches, instance roles; see "Make the switch the only way in" in the README),
- attacks that require an attacker who already controls your user account or your machine,
- missing code signing on unofficial builds.

## Design invariants

Changes must preserve these properties:

1. Tokens, refresh tokens, client secrets and role credentials never leave the main process, except into the
   credentials file (role credentials only) and the OS-encrypted session store.
2. Only sections carrying the `# managed-by: identity-center-creds-manager` marker are ever modified or
   removed.
3. Every IPC handler validates its sender and its arguments.
4. The renderer stays sandboxed, context-isolated, without Node.js integration and under a strict CSP.
