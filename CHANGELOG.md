# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres
to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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
