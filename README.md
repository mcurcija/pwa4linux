# pwa4linux

**Turn web apps (PWAs) into proper Linux desktop apps.**

pwa4linux is a generic, config-driven Electron wrapper. Each web app gets its own launcher entry and window identity. It also gets a system tray icon, a taskbar badge, native notifications and protocol handlers, and **external links open in your default browser**. Microsoft Teams and Outlook are the first targets.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

> [!WARNING]
> **Early development.** Phases 1–8 of the [implementation plan](docs/IMPLEMENTATION_PLAN.md) are built: per-app identity, config, URL policy, tray, badge, permissions, screen sharing, protocol links, launcher management and packages. Several features still await their manual desktop checks ([checklist](docs/manual-tests.md)).

---

## Quick start

1. Download the rpm or deb from the [latest release](https://github.com/mcurcija/pwa4linux/releases) and install it:

   ```sh
   sudo dnf install ./pwa4linux-*.x86_64.rpm     # Fedora, openSUSE
   sudo apt install ./pwa4linux_*_amd64.deb      # Debian, Ubuntu
   ```

   No root? Use the [AppImage](#appimage).
2. Start **Microsoft Teams** or **Microsoft Outlook** from your app menu.
3. Sign in once. The session is kept, so the next start opens signed in.

> [!IMPORTANT]
> **Company account with MFA through Silverfort, Okta, ADFS or a similar IdP?** Add the IdP's host to `authDomains` first, or its page opens in your browser and sign-in never finishes. See [Company sign-in (MFA, IdP)](#company-sign-in-mfa-idp).

## Why?

Firefox can't install PWAs natively. Chromium-based browsers can, but on Linux:

- Links that leave the app open in **that Chromium browser**, not in your default browser.
- There's no tray icon and no "close to tray".
- `navigator.setAppBadge()` shows nothing.
- Protocol handlers, single instance and window grouping work only partly.

Microsoft retired the native Teams client for Linux in 2023 and has never shipped Outlook for Linux. Its advice is "use the PWA in Edge/Chrome", which runs into every point above.

pwa4linux fills that gap. It works for any web app, because each app is just a JSON config rather than a separate project. Every PWA becomes a **separate desktop app**, and all of them run on **one shared Electron runtime**.

## Features

| Feature | Status |
|---|---|
| One shared runtime, one launcher per app (`pwa4linux --app=<id>`, `pwa4linux install`) | 🧪 built, manual check open |
| Separate window identity per app (Wayland `app_id` / X11 `WM_CLASS`) | ✅ KDE Wayland |
| External links open in your **default browser** (via `xdg-open` / portal) | 🧪 built, manual check open |
| Sign-in and SSO stay inside the app (configurable auth/IdP domains) | 🧪 built, manual check open |
| System tray (StatusNotifierItem), close to tray, start in tray | 🧪 built, manual check open |
| Taskbar badge (Unity LauncherEntry) plus a tray icon overlay | 🧪 built, manual check open |
| Native notifications, also while hidden | 🧪 built, manual check open |
| Calls: camera, microphone, screen sharing (PipeWire portal on Wayland) | 🧪 built, manual check open |
| Protocol handlers (`msteams:`, `mailto:`), opt-in default handler | 🧪 built, manual check open |
| Autostart | 🧪 built, manual check open |
| App icons from the site's web app manifest (downloaded on your machine) | 🧪 built, manual check open |
| Native Wayland (Electron ≥ 38 default) | ✅ via Electron |
| Packages: AppImage, deb, rpm | ✅ rpm on Fedora KDE; deb and AppImage checks open |
| Flatpak | 📋 planned |
| `pwa4linux add <url>`: build a config from a site's web app manifest | 💭 later |

## Install

Packages are attached to each [GitHub release](https://github.com/mcurcija/pwa4linux/releases). All of them contain the same runtime and the bundled app configs (Teams, Outlook).

### Fedora, openSUSE (rpm) and Debian, Ubuntu (deb)

```sh
sudo dnf install ./pwa4linux-*.x86_64.rpm     # Fedora
sudo apt install ./pwa4linux_*_amd64.deb      # Debian, Ubuntu
```

The package installs the runtime to `/opt/pwa4linux`, a `pwa4linux` command, and launchers for Teams and Outlook in `/usr/share/applications`. They appear in the app menu right away, and removing the package removes them. You don't need `pwa4linux install`. If you run it anyway, your own launcher in `~/.local/share/applications` takes precedence until you `pwa4linux uninstall` it.

### AppImage

The AppImage needs no root. Launchers point at the AppImage file itself, so put it somewhere it will stay first:

```sh
mkdir -p ~/Applications
mv ~/Downloads/pwa4linux-x86_64.AppImage ~/Applications/
chmod +x ~/Applications/pwa4linux-x86_64.AppImage
~/Applications/pwa4linux-x86_64.AppImage install --all
```

`install` warns if the AppImage is in a temporary directory. To update, replace the file under the same name. If you move it, run `install --all` again. `uninstall --all` removes the launchers.

On **Ubuntu 24.04 and later**, AppArmor blocks the unprivileged user namespaces that Chromium's sandbox needs. AppImages then fail to start with a sandbox error. Use the deb there, because it installs an AppArmor profile. If the AppImage complains about FUSE, install `libfuse2` (`libfuse2t64` on Ubuntu 24.04) or `fuse-libs` (Fedora).

### After installing

```sh
pwa4linux list                         # apps, launchers, link handlers
pwa4linux set-default-mailto outlook   # opt-in: mailto: links open Outlook compose
pwa4linux --help                       # all commands
```

On first start, each app asks you to sign in once. Its session is kept in `~/.config/pwa4linux/<id>`.

**App icons:** pwa4linux ships placeholder icons. After the first start, Teams and Outlook download the icons from their site's web app manifest into `~/.config/pwa4linux/<id>/site-icons/` and use them for the tray and the launcher. The launcher's icon is changed in your own `~/.local/share/applications` (with a deb/rpm, a copy of the package's launcher is written there). They are checked again weekly. Set `"siteIcon": false` in `~/.config/pwa4linux/<id>.json` to keep the placeholders; add `"icon": "/path/to/icon.png"` as well to use your own.

Launchers declare the app's link schemes (`msteams:`, `mailto:`), but pwa4linux never makes itself the default handler on its own; `set-default-mailto` is the opt-in.

### Company sign-in (MFA, IdP)

Many company accounts send MFA through the organisation's own identity provider (IdP), for example **Silverfort**, Okta or ADFS. pwa4linux keeps only known sign-in hosts inside the app (the Microsoft login pages for Teams and Outlook). Any other host counts as an external link, so the IdP page opens in your default browser and the app never finishes signing in.

The fix is a per-user setting: add the IdP's host to `authDomains`.

1. Find the host. Start the sign-in; the page that opens in your browser shows it in the address bar (for Silverfort, typically `oidc.silverfort.com`).
2. Add it for all apps in `~/.config/pwa4linux/defaults.json`, or for one app in `~/.config/pwa4linux/<id>.json` (e.g. `teams.json`):

   ```json
   { "authDomains": ["oidc.silverfort.com"] }
   ```

   The list is appended to the bundled Microsoft hosts, so you don't need to copy them. A host also covers its subdomains.
3. Quit the app from its tray menu (closing the window only hides it) and start it again.

If the file has a mistake, the app names the file and key, e.g. `~/.config/pwa4linux/teams.json: tray.closeToTay: unknown key`.

### Desktop requirements

- **KDE Plasma** works out of the box: tray, taskbar badges, screen sharing.
- **GNOME** needs extensions for two features:
  - Tray icon: [AppIndicator and KStatusNotifierItem Support](https://extensions.gnome.org/extension/615/appindicator-support/). Ubuntu ships it as *Ubuntu AppIndicators*. Without a tray, closing the window quits the app instead of hiding it.
  - Taskbar badges: [Dash to Dock](https://extensions.gnome.org/extension/307/dash-to-dock/) or [Dash to Panel](https://extensions.gnome.org/extension/1160/dash-to-panel/). The stock dash shows no badges, but the tray icon overlay still does.
- **Screen sharing** on Wayland goes through `xdg-desktop-portal` with the backend for your desktop (`xdg-desktop-portal-kde`, `-gnome` or `-wlr`) and PipeWire. Fedora, Ubuntu and most current distributions install these by default. The portal shows its own dialog to pick a screen or window. On X11, pwa4linux shows its own picker.

### Sign-in limitations

- **FIDO2 security keys and passkeys** don't work: Electron has no WebAuthn UI on Linux. Use an authenticator app, MFA push or a one-time code instead.
- **Conditional Access with "compliant device" or Intune policies** needs the Microsoft Identity Broker, which pwa4linux doesn't integrate. If your tenant requires it, sign-in is blocked. Password, MFA and TOTP sign-in work.
- **Staying signed in:** Microsoft keeps the sign-in in session cookies, which Electron drops on quit. Teams and Outlook set `"persistSessionCookies": true`, so those cookies are kept for 30 days, as Chrome does with "Continue where you left off". This also applies if your organisation turned off "Stay signed in?". Set it to `false` in `~/.config/pwa4linux/<id>.json` to sign in on every start.
- **Your organisation's own sign-in page** (an IdP such as Okta, ADFS or Silverfort) opens in your browser unless it is listed in `authDomains`, which breaks sign-in. See [Company sign-in (MFA, IdP)](#company-sign-in-mfa-idp).

## Development

Requirements: Linux, Node.js ≥ 22 (CI uses 24), npm.

```sh
git clone <this-repo-url> pwa4linux
cd pwa4linux
npm install

npm start -- --app=teams     # or --app=outlook
npm start -- --app=pwademo   # test target, no login needed
```

### Scripts

| Command | What it does |
|---|---|
| `npm start -- --app=<id>` | Build, then run Electron with the given app |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm run dev` | `tsc --watch` |
| `npm test` | Unit tests (vitest) |
| `npm run lint` / `npm run typecheck` | ESLint / `tsc --noEmit` |
| `npm run format` | Prettier |
| `npm run schema` | Regenerate `apps/schema.json` from the zod schema |
| `npm start -- install <id>…` | Add launchers for this checkout to `~/.local/share/applications` (also `uninstall`, `list`, `set-default`; `npm start -- --help`) |
| `npm run check` | Lint, format check, typecheck and tests, the same steps CI runs |
| `npm run dist` | Build the AppImage, deb and rpm into `release/` (`npm run dist:dir` for an unpacked tree only) |

### Packages and releases

`npm run dist` runs electron-builder with [`packaging/electron-builder.config.ts`](packaging/electron-builder.config.ts). Before that, `npm run system-files` writes the Teams and Outlook launchers into `build/linux/share`, which the deb and rpm install to `/usr/share`. The rpm target needs `rpmbuild` (`rpm-build` on Fedora, `rpm` on Ubuntu). On Fedora, electron-builder's bundled fpm also needs `libxcrypt-compat`.

Releases come from [`.github/workflows/release.yml`](.github/workflows/release.yml). Set `version` in `package.json`, commit, then push a matching tag (`git tag v0.1.0 && git push origin v0.1.0`). The workflow runs the checks, builds the packages and attaches them to a new GitHub release with a `SHA256SUMS` file.

## How it works

```mermaid
flowchart LR
  T["pwa4linux-teams.desktop<br/>Exec=pwa4linux --app=teams %u"] --> RT
  O["pwa4linux-outlook.desktop<br/>Exec=pwa4linux --app=outlook %u"] --> RT
  RT["pwa4linux runtime<br/>(one Electron install)"] --> A["per app: own userData,<br/>single-instance lock, window identity,<br/>tray icon, badge"]
```

- Every app is described by a JSON file in [`apps/`](apps/), validated against [`apps/schema.json`](apps/schema.json). Users can override any key in `~/.config/pwa4linux/<id>.json`, and set keys for all apps in `~/.config/pwa4linux/defaults.json`.
- Each app gets its own `userData` directory: separate cookies, storage and single-instance lock.
- Bundled apps: [`teams`](apps/teams.json), [`outlook`](apps/outlook.json).
- Test targets that need no account, for the manual checklist:
  - [`pwademo`](apps/pwademo.json) loads [What PWA Can Do Today](https://whatpwacando.today/), which has demo pages for notifications, link handling and other web APIs.
  - [`badgedemo`](apps/badgedemo.json) loads the [Chrome App Badging API sample](https://googlechrome.github.io/samples/badging-api/), which calls `navigator.setAppBadge()`.
  - Manifest features such as `protocol_handlers`, `file_handlers` and `shortcuts` don't take effect in Electron. pwa4linux provides them through its own `.desktop` entries.

A minimal app config needs only `id`, `name` and `startUrl`; everything else has a default. The full schema (domains, permissions, tray, badge, protocols, …) is in [§5.3 of the analysis](docs/INITIAL_ANALYSIS.md#53-app-config-schema).

User overrides are validated too. The most common one is adding a company IdP to `authDomains`, see [Company sign-in (MFA, IdP)](#company-sign-in-mfa-idp).

## Known limitations

These follow from Electron and the Linux desktop. Each one is explained, with its workaround, under Install:

- Sign-in: FIDO2 keys and passkeys, Intune "compliant device" policies, company IdPs. See [Sign-in limitations](#sign-in-limitations).
- GNOME tray and badges, screen sharing. See [Desktop requirements](#desktop-requirements).
- AppImage on Ubuntu ≥ 24.04. See [AppImage](#appimage).
- **Window position** isn't restored on Wayland, because the compositor decides placement. Window size is restored.

## Related projects

- [teams-for-linux](https://github.com/IsmaelMartinez/teams-for-linux): an excellent Teams-only wrapper and the main reference for this project.
- [PWAsForFirefox](https://github.com/filips123/PWAsForFirefox): generic PWAs on Firefox, without tray or badge.
- [Ferdium](https://github.com/ferdium/ferdium-app): many services in one hub window.

The [analysis](docs/INITIAL_ANALYSIS.md#4-existing-projects) has a full comparison.

## Documentation

- [Initial analysis & architecture](docs/INITIAL_ANALYSIS.md)
- [Implementation plan](docs/IMPLEMENTATION_PLAN.md)
- [Manual test checklist](docs/manual-tests.md), run before each release

## Contributing

The project is very young. Issues and ideas are welcome. Before opening a pull request, run `npm run check`.

## License

[MIT](LICENSE) © 2026 Mario Curcija

pwa4linux is not affiliated with or endorsed by Microsoft. Microsoft Teams and Outlook are trademarks of Microsoft Corporation.
