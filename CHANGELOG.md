# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres
to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.2.3] - 2026-12-02

### Fixed

- When the Identity Center session ended, loading accounts could fail with a bare "UnknownError". AWS
  rejecting the sign-in (HTTP 401/403, with or without an error type) is now recognised as an ended
  session: the panel explains it and offers "Sign in again".
- Other errors from AWS name the HTTP status instead of "UnknownError", and a failed account load
  offers "Try again" and "Sign in again".

## [0.2.2] - 2026-11-29

### Fixed

- "Open default browser" during sign-in failed with "Refusing to open untrusted URL" when AWS sent the
  device sign-in page on its new `<region>.signin.aws` domain. That domain is now allowed.

## [0.2.1] - 2026-11-29

### Changed

- Building from source requires Node.js 24 (the version bundled with Electron); `.nvmrc` pins it.
- Release builds run on Node.js 24 with up-to-date GitHub Actions (checkout, setup-node, upload/download
  artifact and build provenance attestation).

## [0.2.0] - 2026-11-29

### Added

- Edit an Identity Center's name, access portal URL and region. Changing the URL or region signs out and
  switches off that Identity Center's profiles; profile names are kept.
- Collapsible accounts, plus "Collapse all" / "Expand all", so long lists of permission sets stay manageable.
  The layout is remembered per Identity Center.
- Copy button next to each profile name, to paste it as `AWS_PROFILE` in tool configurations.
- New version notice: the app asks GitHub for the latest release at start-up and every 6 hours and, when
  there is a newer one, shows a bar with a link to download it (plus a desktop notification if it is found
  while the app is in the tray). Nothing is downloaded or installed automatically. Can be turned off in
  Settings.

### Changed

- Sign-in failures caused by a wrong access portal URL or region are explained (AWS only answers
  `InvalidRequestException`) and stay on the panel with a shortcut to edit the configuration.
- The add dialog warns when the region contradicts the one in a `…portal.<region>.app.aws` URL or is not a
  known AWS region, and rejects URLs that are not AWS access portal addresses.

## [0.1.1] - 2026-11-28

### Added

- Release workflow that builds the Windows, macOS and Linux installers on version tags and publishes them
  as GitHub releases with SHA-256 checksums and build provenance attestations.
- Installation guide (`docs/INSTALL.md`) and download links for every platform in the README.
- This changelog.

### Changed

- The README presents the project as an AWS credentials kill switch for AI agents, explains which other
  credential sources must be absent for the switch to be effective and lists related projects.
- Installer file names no longer contain the version, so "latest release" download links stay stable.
- Windows builds produce one installer per architecture instead of an additional combined installer.

### Fixed

- Unsigned macOS builds re-apply the ad-hoc signature after the Electron fuses are flipped, so they start
  on Apple silicon.

## [0.1.0] - 2026-11-28

### Added

- Desktop app to connect several AWS IAM Identity Centers through the OAuth device flow, with a copyable
  sign-in link to approve it in any browser.
- One switch per account and permission set that writes or removes a managed profile in the shared
  credentials file, with customisable profile names.
- Format-preserving, atomic edits of the credentials file that never touch profiles created by hand.
- Automatic renewal of role credentials and Identity Center tokens, system tray indicator, "switch off
  all" and optional cleanup on exit.
- Encrypted session storage through the OS keychain, sandboxed renderer, validated IPC and hardened
  Electron fuses.
