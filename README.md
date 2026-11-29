# pwa4linux

**Turn web apps (PWAs) into proper Linux desktop apps.**

pwa4linux is a generic, config-driven Electron wrapper. Each web app gets its own launcher entry and window identity. It also gets a system tray icon, a taskbar badge, native notifications and protocol handlers, and **external links open in your default browser**. Microsoft Teams and Outlook are the first targets.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

> [!WARNING]
> **Early development.** Phases 1–7 of the [implementation plan](docs/IMPLEMENTATION_PLAN.md) are built: per-app identity, config, URL policy, tray, badge, permissions, screen sharing, protocol links and launcher management. Several still await their manual desktop checks, and there are no packages yet (Phase 8).

---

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
| Native Wayland (Electron ≥ 38 default) | ✅ via Electron |
| Packages: AppImage, deb, rpm, then Flatpak | 📋 planned |
| `pwa4linux add <url>`: build a config from a site's web app manifest | 💭 later |

## Getting started (development)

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

To keep your organisation's sign-in page inside the app, add its host to `authDomains`. The lists are appended to the bundled ones:

```jsonc
// ~/.config/pwa4linux/defaults.json (all apps) or ~/.config/pwa4linux/teams.json
{ "authDomains": ["oidc.example.com"] }
```

### Launchers and links

```sh
pwa4linux install --all            # launchers + icons for Teams and Outlook (demo apps skipped)
pwa4linux list                     # what is installed, which links each app handles
pwa4linux set-default-mailto outlook   # opt-in: mailto: links open Outlook compose
```

Launchers declare the app's link schemes (`msteams:`, `mailto:`), but pwa4linux never makes itself the default handler on its own. In a checkout, run these as `npm start -- install --all` and so on.

Errors name the file and key, e.g. `~/.config/pwa4linux/teams.json: tray.closeToTay: unknown key`.

## Known limitations

These follow from Electron and the Linux desktop. The README for the first release will document each workaround.

- **FIDO2 security keys and passkeys** don't work in Electron on Linux. Use an authenticator app or MFA push instead.
- **Conditional Access / Intune "compliant device"** policies need the Microsoft Identity Broker. Tenants that require it will block a plain wrapper.
- **Tray on stock GNOME** (Fedora, Arch, upstream) needs the *AppIndicator and KStatusNotifierItem Support* extension. Ubuntu ships it by default.
- **Badges on the stock GNOME dash** don't show. Use Dash-to-Dock or Dash-to-Panel, or rely on the tray icon overlay.
- **Window position** isn't restored on Wayland, because the compositor decides placement. Window size is restored.
- **Screen sharing** needs `xdg-desktop-portal` (with the `-gnome`, `-kde` or `-wlr` backend) and PipeWire.

## Related projects

- [teams-for-linux](https://github.com/IsmaelMartinez/teams-for-linux): an excellent Teams-only wrapper and the main reference for this project.
- [PWAsForFirefox](https://github.com/filips123/PWAsForFirefox): generic PWAs on Firefox, without tray or badge.
- [Ferdium](https://github.com/ferdium/ferdium-app): many services in one hub window.

The [analysis](docs/INITIAL_ANALYSIS.md#4-existing-projects) has a full comparison.

## Documentation

- [Initial analysis & architecture](docs/INITIAL_ANALYSIS.md)
- [Implementation plan](docs/IMPLEMENTATION_PLAN.md)

## Contributing

The project is very young. Issues and ideas are welcome. Before opening a pull request, run `npm run check`.

## License

[MIT](LICENSE) © 2026 Mario Curcija

pwa4linux is not affiliated with or endorsed by Microsoft. Microsoft Teams and Outlook are trademarks of Microsoft Corporation.
