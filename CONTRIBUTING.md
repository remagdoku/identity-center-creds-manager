# Contributing

Thanks for your interest in improving Identity Center Creds Manager! Bug reports, ideas, documentation fixes
and code are all welcome.

- **Bugs and feature requests:** open an [issue](https://github.com/remagdoku/identity-center-creds-manager/issues/new/choose).
  Never paste credentials or the contents of `~/.aws/credentials`.
- **Questions:** use [Discussions](https://github.com/remagdoku/identity-center-creds-manager/discussions).
- **Security issues:** report them privately, see [SECURITY.md](SECURITY.md).

## Setting up

You need [Node.js](https://nodejs.org/) 24 (the version Electron bundles) and Git. The repository pins it in
`.nvmrc`, so with nvm:

```bash
nvm install 24
nvm use 24
```

Then:

```bash
git clone https://github.com/remagdoku/identity-center-creds-manager.git
cd identity-center-creds-manager
npm ci
npm run dev        # starts the app with hot reload
```

The development build uses the same data folder as an installed copy, and only one instance can run at a
time: quit the installed app from its tray menu first.

To try it without an AWS account of your own, you need access to some IAM Identity Center instance. The
unit and integration tests run against fakes and need no AWS access at all.

## Making a change

The project follows a light [git flow](https://nvie.com/posts/a-successful-git-branching-model/):

- `main` holds released code; every release is a `vX.Y.Z` tag on it.
- `develop` is where work is integrated. **Open pull requests against `develop`.**
- Create your branch from `develop` and name it `feature/<short-name>` (or `fix/<short-name>`).

Before opening the pull request, run what CI runs:

```bash
npm run lint
npm run typecheck
npm test
npx prettier --check .
npx electron-vite build
```

`npm run format` fixes formatting.

### Tests

- Logic lives in `src/main/core` and is tested with [Vitest](https://vitest.dev/) next to the code
  (`*.test.ts`). Changes there need tests.
- `credentials-manager.test.ts` drives the whole core against a fake Identity Center and a temporary
  credentials file; it is usually the best place for a behaviour test.
- For UI changes, add a screenshot or a short recording to the pull request.

### Security invariants

This app hands out AWS credentials, so a few rules are not negotiable (they are listed in
[SECURITY.md](SECURITY.md#design-invariants)):

1. Tokens and credentials never reach the renderer, logs or any destination other than the credentials file
   and the OS-encrypted session store.
2. Only sections marked `# managed-by: identity-center-creds-manager` are ever changed or removed.
3. Every IPC handler checks its sender and validates its arguments (see `src/main/core/validation.ts`).
4. The renderer stays sandboxed, context-isolated and under a strict Content-Security-Policy.

New dependencies, network requests or IPC channels deserve an explanation in the pull request.

### Commit messages

Use [Conventional Commits](https://www.conventionalcommits.org/):

```
feat: switch a profile on for a limited time
fix: keep hand-written sections when the file uses CRLF line endings
docs: explain the macOS Gatekeeper prompt
```

Common types: `feat`, `fix`, `docs`, `test`, `refactor`, `build` (dependencies, packaging), `ci` and `chore`.
Write the subject in the imperative and explain the _why_ in the body when it is not obvious.

### Changelog

User-visible changes go under `## [Unreleased]` in [CHANGELOG.md](CHANGELOG.md), following
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). The release notes on GitHub are taken from it.

## Releases

Releases are cut by the maintainer: a `release/X.Y.Z` branch bumps the version and dates the changelog, is
merged into `main` and tagged `vX.Y.Z`. The tag triggers the [release workflow](.github/workflows/release.yml),
which builds the installers on every platform and publishes them with checksums and build provenance
attestations.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
