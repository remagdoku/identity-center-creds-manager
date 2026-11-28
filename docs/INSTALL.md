# Installation guide

- [Download](#download)
- [Verify the download](#verify-the-download)
- [Windows](#windows)
- [macOS](#macos)
- [Linux](#linux)
- [Uninstalling](#uninstalling)
- [Building from source](#building-from-source)

## Download

Installers for every version are published on the [releases page](../../../releases). The links below
always point to the latest release:

| Platform                 | File                                                                                                                       |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| Windows 10/11 (x64)      | [IdentityCenterCredsManager-Setup-x64.exe](../../../releases/latest/download/IdentityCenterCredsManager-Setup-x64.exe)     |
| Windows 11 on Arm        | [IdentityCenterCredsManager-Setup-arm64.exe](../../../releases/latest/download/IdentityCenterCredsManager-Setup-arm64.exe) |
| macOS, Apple silicon     | [IdentityCenterCredsManager-arm64.dmg](../../../releases/latest/download/IdentityCenterCredsManager-arm64.dmg)             |
| macOS, Intel             | [IdentityCenterCredsManager-x64.dmg](../../../releases/latest/download/IdentityCenterCredsManager-x64.dmg)                 |
| Linux (AppImage, x86_64) | [IdentityCenterCredsManager-x86_64.AppImage](../../../releases/latest/download/IdentityCenterCredsManager-x86_64.AppImage) |
| Debian / Ubuntu (amd64)  | [identity-center-creds-manager_amd64.deb](../../../releases/latest/download/identity-center-creds-manager_amd64.deb)       |
| Checksums                | [SHA256SUMS.txt](../../../releases/latest/download/SHA256SUMS.txt)                                                         |

To download a specific version, open it on the releases page; the file names are the same in every release.

## Verify the download

This app writes AWS credentials to your disk, so it is worth checking that the installer is the one built
by this repository's release workflow.

**Checksum.** Download `SHA256SUMS.txt` from the same release and compare:

```powershell
# Windows (PowerShell): compare the output with the matching line in SHA256SUMS.txt
(Get-FileHash .\IdentityCenterCredsManager-Setup-x64.exe -Algorithm SHA256).Hash.ToLower()
```

```bash
# macOS
shasum -a 256 -c SHA256SUMS.txt --ignore-missing
# Linux
sha256sum -c SHA256SUMS.txt --ignore-missing
```

**Build provenance.** Each file is attested by GitHub Actions. With the [GitHub CLI](https://cli.github.com/):

```bash
gh attestation verify IdentityCenterCredsManager-Setup-x64.exe --repo remagdoku/identity-center-creds-manager
```

A successful verification proves the file was built by the release workflow from this repository's
source at the tagged commit.

## Windows

1. Download `IdentityCenterCredsManager-Setup-x64.exe` (or `-arm64` on Arm devices) and run it.
2. The installer is not code-signed yet, so Microsoft Defender SmartScreen may show
   _"Windows protected your PC"_. Click **More info** → **Run anyway**.
3. Choose the installation folder. The app installs for your user only and does not need administrator
   rights.
4. Start **Identity Center Creds Manager** from the Start menu.

Closing the window keeps the app running in the notification area (system tray) so that switched-on
profiles keep being renewed. Use **Quit** in the tray menu to exit.

## macOS

1. Download the `.dmg` for your Mac: `arm64` for Apple silicon (M1 and later), `x64` for Intel.
2. Open it and drag **Identity Center Creds Manager** to **Applications**.
3. The app is not signed or notarized yet, so the first launch is blocked by Gatekeeper. Either:
   - open **System Settings → Privacy & Security**, scroll to the message about the app and click
     **Open Anyway**, or
   - remove the quarantine flag in Terminal:

     ```bash
     xattr -dr com.apple.quarantine "/Applications/Identity Center Creds Manager.app"
     ```

4. Sign-in sessions are stored encrypted in your login Keychain; macOS may ask you to allow access the
   first time.

The app shows an icon in the menu bar while it runs. Use **Quit** in its menu to exit.

## Linux

### Debian / Ubuntu (.deb)

```bash
sudo apt install ./identity-center-creds-manager_amd64.deb
```

The app appears in your applications menu as **Identity Center Creds Manager**.

### AppImage (other distributions)

```bash
chmod +x IdentityCenterCredsManager-x86_64.AppImage
./IdentityCenterCredsManager-x86_64.AppImage
```

- AppImages need FUSE 2: `sudo apt install libfuse2` (`libfuse2t64` on Ubuntu 24.04 and later).
- Some distributions (notably Ubuntu 23.10 and later) restrict the unprivileged user namespaces that the
  Chromium sandbox uses, and the AppImage may refuse to start. Prefer the `.deb` package there. Do not
  work around it with `--no-sandbox`: the sandbox is part of the app's security model.

### Desktop requirements

- **Keyring.** Sign-in sessions are persisted only if a Secret Service keyring (GNOME Keyring, KWallet) is
  available. Without one the app still works but keeps sessions in memory, so you sign in again after
  each restart. Secrets are never written to disk in plain text.
- **Tray icon.** GNOME needs the AppIndicator extension (enabled by default on Ubuntu) to show the tray icon.

## Uninstalling

First click **Switch off all** (or quit the app with "Switch off all profiles when the app quits"
enabled) so that no managed profiles are left in `~/.aws/credentials`. Any that remain are harmless once
they expire, and the app also removes leftovers the next time it starts.

- **Windows:** Settings → Apps → Installed apps → Identity Center Creds Manager → Uninstall. Settings and
  the encrypted session store are removed too.
- **macOS:** quit the app and move it from Applications to the Trash. Settings and the encrypted session
  store live in the app's folder under `~/Library/Application Support/`; delete it to remove them.
- **Linux:** `sudo apt remove identity-center-creds-manager`, or delete the AppImage. Settings and the
  encrypted session store live in the app's folder under `~/.config/`.

## Building from source

Requirements: [Node.js](https://nodejs.org/) 24 or later and Git. With nvm, `nvm install 24` and `nvm use 24` pick the right version (see `.nvmrc`).

```bash
git clone https://github.com/remagdoku/identity-center-creds-manager.git
cd identity-center-creds-manager
npm ci
npm test
npm run package:win     # or package:mac / package:linux
```

The installers are written to `dist/`. Each platform's installers must be built on that platform.

## Publishing a release (maintainers)

1. Update `CHANGELOG.md` and the version in `package.json` (on a `release/x.y.z` branch, following git flow).
2. Merge into `main` and push a tag `vX.Y.Z` that matches the version.
3. The [release workflow](../.github/workflows/release.yml) builds every installer and publishes the GitHub
   release with checksums, provenance attestations and the changelog section as release notes.
