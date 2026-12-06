# pwa4linux — Implementation Plan

Based on `INITIAL_ANALYSIS.md`. Section references (§) point to that document.

## Decisions

| Topic | Decision |
|---|---|
| Architecture | **Shared runtime**: one Electron install, launched as `pwa4linux --app=<id>`. Each app gets its own `.desktop`, icon, `userData` and single-instance lock (§5.1) |
| Language | **TypeScript**, compiled with `tsc`, no bundler |
| Runtime | **Electron 45.x** (current stable). Needs ≥ 44 for libunity-free badges and ≥ 38 for native Wayland |
| Packaging | electron-builder 26.x for AppImage, deb and rpm. Flatpak manifest comes later |
| Config validation | **zod** schemas, which give TS types and runtime validation in one place. JSON Schema is generated from them for editor support (deviation from §6: zod instead of ajv) |
| D-Bus | **`gdbus` CLI** (glib2) for the few calls we need, e.g. the SNI host check (Phase 4). No D-Bus library; badges use `app.setBadgeCount()`. Flatpak needs `--talk-name=org.kde.StatusNotifierWatcher` |
| Tests | **vitest** for pure logic, plus a manual checklist for desktop integration |
| Lint/format | ESLint (typescript-eslint) + Prettier |
| Repo | git + GitHub Actions: lint, typecheck and test on every push; AppImage/deb/rpm on tags |
| Primary dev/test env | Fedora 45, **KDE Plasma on Wayland** |
| Secondary test envs | GNOME (Fedora VM, with and without AppIndicator + Dash-to-Dock), Ubuntu VM, one X11 session |
| Test account | Work M365 tenant, password + MFA app, no Conditional Access |

## Code Layout

```
pwa4linux/
├── src/
│   ├── main.ts              # entry: CLI parse → per-app bootstrap or subcommand
│   ├── app.ts               # running one app: config, bootstrap, window, tray, links
│   ├── cli.ts               # --app, --ozone override, install/uninstall/list subcommands
│   ├── bootstrap.ts         # userData, desktop identity, single-instance, UA (before ready)
│   ├── config/
│   │   ├── schema.ts        # zod schema + inferred AppConfig type
│   │   └── load.ts          # bundled apps/*.json + ~/.config/pwa4linux/<id>.json deep-merge
│   ├── policy/
│   │   ├── url.ts           # PURE: hostMatches, classifyUrl, isSafeExternal
│   │   ├── permissions.ts   # PURE: decidePermission (config allow-list + internal origins)
│   │   └── install.ts       # wires url.ts into web-contents-created
│   ├── window.ts            # BrowserWindow factory, size persistence, close-to-tray
│   ├── window-state.ts      # PURE: saved state parsing, bounds restore, Wayland detection
│   ├── tray.ts              # Tray + context menu
│   ├── tray-host.ts         # SNI host detection via gdbus (output parser is pure)
│   ├── icon.ts              # PURE: raster icon for nativeImage, PNG size check
│   ├── site-icon.ts         # PURE: icons from the site's web app manifest (#15)
│   ├── site-icon-store.ts   # downloaded icons in userData (fs only)
│   ├── site-icon-fetch.ts   # reads the manifest link, downloads with the app's session
│   ├── badge/
│   │   ├── sources.ts       # PURE: title regex parser; appBadge/dom adapters
│   │   ├── launcher.ts      # app.setBadgeCount + gdbus LauncherEntry fallback
│   │   ├── overlay.ts       # PURE: count drawn onto the tray icon bitmap
│   │   └── install.ts       # wires the configured source into launcher + tray
│   ├── permissions.ts       # permission request/check handlers
│   ├── notifications.ts     # notification click → show and focus the window
│   ├── screenshare/
│   │   ├── picker.ts        # PURE: portal vs. picker flow, picker items, picker page
│   │   ├── picker-preload.ts  # X11 picker: builds the list, reports the choice
│   │   └── install.ts       # setDisplayMediaRequestHandler + picker window
│   ├── protocols.ts         # PURE: protocol URL → https URL templating
│   ├── desktop-entry.ts     # PURE: render .desktop file text
│   ├── launchers.ts         # .desktop + hicolor icons in ~/.local/share (fs only)
│   ├── commands.ts          # install/uninstall/list/set-default (external tools injected)
│   ├── autostart.ts         # ~/.config/autostart/<id>.desktop
│   └── preload.ts           # minimal: setAppBadge shim + DOM badge observer
├── apps/                    # bundled app configs + icons
│   ├── teams.json  outlook.json  icons/
├── test/                    # vitest (pure modules only)
├── packaging/               # electron-builder config, deb/rpm after-install scripts, flatpak/
├── .github/workflows/       # ci.yml, release.yml
└── docs/                    # analysis, this plan, README fragments, manual test checklist
```

Rule: anything with logic worth testing goes in a **pure module** with no `electron` import. Electron wiring stays thin.

---

## Phase 0: Scaffold (½ day)

- `git init`, `.gitignore`, `package.json` (`"main": "dist/main.js"`, `"desktopName"`), `tsconfig.json` (strict, `module: nodenext`, outDir `dist`).
- Dev dependencies: `electron@45`, `typescript`, `vitest`, `eslint`, `typescript-eslint`, `prettier`, `electron-builder`. Dependencies: `zod`. (`dbus-next` was dropped: it is unmaintained and pulls in vulnerable `usocket`/`node-gyp`/`request`. Choose the D-Bus approach in Phase 4/5: Electron ≥ 44 `setBadgeCount` may make it unnecessary; otherwise use a maintained client or `gdbus` CLI.)
- Scripts: `build` (tsc), `dev` (tsc --watch plus electron), `start -- --app=teams`, `lint`, `typecheck`, `test`.
- `.github/workflows/ci.yml`: Node 24, `npm ci`, lint, typecheck, test.
- MIT or Apache-2.0 license. **→ your decision**

**Done when**: `npm start -- --app=teams` opens a window that loads Teams, and CI is green.

## Phase 1: Identity spike, the go/no-go gate (1–2 days)

This phase proves the riskiest assumption of the shared runtime: **two apps from one Electron binary show up as two distinct desktop apps**.

1. `bootstrap.ts`:
   - parse `--app=<id>`
   - `app.setPath('userData', ~/.config/pwa4linux/<id>)`
   - `requestSingleInstanceLock()`
   - strip the UA tokens (§3.8)
   - set the desktop identity (see experiments below)
2. A dev launcher script that writes `~/.local/share/applications/pwa4linux-<id>.desktop` with `Exec=<repo>/node_modules/.bin/electron <repo> --app=<id> %u`, `Icon=`, `StartupWMClass=pwa4linux-<id>`.
3. Identity experiments. Record what sets the Wayland `app_id` and the X11 `WM_CLASS`:
   - a) `app.setDesktopName('pwa4linux-<id>.desktop')` before ready
   - b) `--class=pwa4linux-<id>` on the Exec line
   - c) `CHROME_DESKTOP=pwa4linux-<id>.desktop` env
   - Measure with `WAYLAND_DEBUG=1 … 2>&1 | grep set_app_id` and the KWin debug console (Wayland), and `xprop WM_CLASS` (X11 / `--ozone-platform=x11`).
4. `app.setBadgeCount(3)` from a dev hotkey: does the badge show on the right KDE taskbar entry?
5. Sign in to Teams and Outlook with the work tenant. Open a link to check it goes to the default browser (minimal url-policy).

**Go** if each app gets its own taskbar entry with the right icon, pinning works, and the badge lands on the right entry.
**No-go fallback**: switch to per-app builds (§5.1 option B). Only `bootstrap.ts` and packaging change; everything else is reused.

Write the results into the analysis (§3.4) and remove the matching ⚠️ markers.

## Phase 2: Config system (1 day)

- `config/schema.ts`: zod schema matching §5.3, with defaults (tray on, closeToTray on, size 1280×800, …).
- `config/load.ts`: bundled `apps/<id>.json` + optional user override, deep-merged and validated, with readable errors (`teams.json: badge.pattern: invalid regex`).
- Consider a shared user file for all apps (e.g. `~/.config/pwa4linux/defaults.json`): an organisation IdP such as `oidc.silverfort.com` is needed by Teams and Outlook alike, and the Phase 1 spike had to repeat it in `teams.json` and `outlook.json`.
- `apps/teams.json` and `apps/outlook.json` with real domains (§5.3), plus icons (SVG and 256 px PNG).
- Generate `apps/schema.json` from zod for editor completion.
- **Tests**: merge precedence, defaults, invalid regex, unknown app id.

Done (2026-11-29):
- Layers, lowest precedence first: `apps/<id>.json` → `~/.config/pwa4linux/defaults.json` (shared by all apps; app-specific keys such as `id`, `startUrl` and `protocols` are rejected there) → `~/.config/pwa4linux/<id>.json`. Objects merge key by key, arrays replace, except `internalDomains`/`authDomains`, which are appended so an IdP can be added without copying the bundled lists.
- Every error line names the file that supplied the bad value, e.g. `~/.config/pwa4linux/teams.json: tray.closeToTay: unknown key`. Objects are strict, so typos are errors.
- `apps/schema.json` is generated by `npm run schema`; a test fails when it is stale. It describes full configs, so editors flag the missing required keys in user override files.
- Icons are generic placeholders (chat bubbles, envelope), not the Microsoft logos.
- Not consumed yet: `tray`, `badge`, `permissions`, `protocols`, `autostart` and `window.rememberSize` (Phases 4–7). `window` sizes and `userAgent` are used.

## Phase 3: URL policy (1 day)

- `policy/url.ts`, pure:
  - `hostMatches` (exact host or dot-suffix)
  - `isSafeExternal` (http/https/mailto/tel only)
  - `classifyNavigation(url, cfg) → 'internal' | 'external' | 'blocked'`
- `policy/install.ts`: `web-contents-created` → `setWindowOpenHandler` + `will-navigate`. Handle `about:blank` popups that forward a link: allow them, then open externally and close on their first external navigation (§3.1).
- **Tests**: lookalike domains (`evilmicrosoftonline.com`, `teams.microsoft.com.evil.net`), IP/punycode hosts, `javascript:`/`file:`/`smb:` blocked, auth domains internal.
- **Manual**: link in a Teams chat, link in an Outlook mail (safelinks), "open in browser" menus, meeting join popup, SharePoint file link.

Done (2026-11-29), manual checks still open:
- `policy/url.ts` holds every decision: `allowedDomains(cfg)` (startUrl host + internal + auth domains, one list for popups and navigations), `classifyNavigation`, `decideWindowOpen` and `decideNavigation`. `install.ts` only wires them up.
- Hosts are compared after WHATWG parsing, so case, punycode, `%2e`, `\@` and userinfo tricks are handled by the parser. A trailing dot (`host.`) counts as the same host. IP hosts only match when listed literally.
- `blob:` URLs whose origin is internal stay in the app (file previews); other blobs, `data:`, `about:` (except a blank popup), `file:`, `javascript:` and unknown schemes such as `msteams:` are blocked and logged.
- Only popups opened blank are closed when their first navigation leaves the app; they are tracked through `did-create-window`, so the main window is never closed by the policy. Allowed popups get `autoHideMenuBar`.
- `will-redirect` stays unguarded (§3.1), and so do subframes (`will-navigate` fires for the main frame only).

## Phase 4: Window & tray (1–2 days)

- `window.ts`:
  - `contextIsolation`, `sandbox`, `backgroundThrottling: false`
  - persist size (and position on X11 only)
  - close → hide when `closeToTray` and a tray exists; otherwise quit
  - `before-quit` sets an `isQuitting` flag
- `tray.ts`:
  - icon
  - menu items: Show/Hide, Reload, Start at login (toggle), Quit
  - `click` toggles the window, which is host-dependent (§3.2)
- `startInTray`: create the window hidden.
- Tray-less fallback: if no SNI host is found, close-to-tray must **not** hide the window, or the user could never get it back. Detect via `org.kde.StatusNotifierWatcher` on the session bus (`gdbus`, see Decisions).
- `autostart.ts`: write/remove `~/.config/autostart/pwa4linux-<id>.desktop`.

Done (2026-11-29), manual checks still open:
- Pure modules: `window-state.ts` (parse/restore/capture, `isWayland`), `tray-host.ts` (gdbus output parser), `icon.ts` (SVG → sibling PNG for `nativeImage`, which can't load SVG), `autostart.ts` (entry rendering and file handling). `window.ts` and `tray.ts` only wire them up.
- Window state lives in `<userData>/window-state.json`: size and maximized always, position only on X11. Wayland is assumed when `--ozone-platform=wayland`, or with no explicit `x11` when `WAYLAND_DISPLAY` is set or `XDG_SESSION_TYPE=wayland`. The size is clamped to the minimum and to the largest work area; a position is dropped unless 100×50 px of the window stay on some work area. Saved debounced (500 ms) and on close, written atomically.
- Tray host: `gdbus call … org.freedesktop.DBus.Properties.Get org.kde.StatusNotifierWatcher IsStatusNotifierHostRegistered`, once at startup with a 2 s timeout. Any failure counts as "no tray": close then quits and `startInTray`/`--hidden` are ignored. The tray icon is still created (Electron's XEmbed fallback may work on X11). A host that appears later is not noticed until the next start.
- Tray menu: Show/Hide (label follows the window), Reload, Start at login (checkbox), Quit. `click` toggles. Apps without an icon use `apps/icons/default.{svg,png}`.
- Autostart: the entry runs the app with `--hidden` (new CLI flag, starts in the tray). The file is the source of truth: config `autostart: true` creates it once per app (marker `<userData>/autostart-applied`), so switching it off in the tray sticks. An existing entry is rewritten at startup so its Exec follows a moved AppImage or checkout. Exec is `$APPIMAGE`, the packaged binary, or `electron <appPath>` in dev.

## Phase 5: Badge (1–2 days)

- `badge/sources.ts`:
  - `title`: regex from config, pure and tested
  - `appBadge`: check whether Electron already forwards `navigator.setAppBadge` (⚠️). If not, inject a main-world shim that relays to IPC
  - `dom`: preload `MutationObserver` on a selector, throttled
- `badge/launcher.ts`: `app.setBadgeCount(n)`. A LauncherEntry fallback behind config `badge.forceDbus` (§3.3), via `gdbus emit` (see Decisions).
- `badge/overlay.ts`: tray icon with the count drawn on it (pre-rendered digits composited with `nativeImage`, or an offscreen canvas), plus the tooltip "Teams: 3 unread".
- Find the real badge source for Teams v2 and Outlook (⚠️) and put it in the app configs.

Done (2026-11-29), manual checks and the Teams/Outlook source still open:
- `navigator.setAppBadge` ✅: Electron 45.5 forwards it to the app badge count itself (§3.3). The preload replaces it anyway (`contextBridge.executeInMainWorld`) and relays to IPC, because the main process needs the count for the tray overlay and must be the only writer. Calls from service workers bypass the shim.
- Pure modules: `badge/sources.ts` (title regex, DOM text, `setAppBadge` value validation, overlay label, tooltip), `badge/overlay.ts` (draws a red pill with `1`…`9`/`9+`, or a dot for the flag form, onto the BGRA bitmap from `nativeImage.toBitmap()`: built-in 5×7 font, 4×4 supersampled, no assets or canvas), `launcherEntryArgs` in `badge/launcher.ts`.
- `badge/install.ts` takes updates only from the main frame of the main window, coalesces them (100 ms), drops repeats and clears the launcher badge when the window closes. In dev (`!app.isPackaged`) it logs every source, including the ones `badge.source` ignores (`pwa4linux: badge title "(3) Chat | …" → 3`). That log is how to find the Teams/Outlook source.
- `dom` source: the preload gets the selector via `additionalArguments`, observes the document and sends the selector's text at most once a second; main parses the first digit run.
- The flag form shows a dot on the tray and clears the launcher count (LauncherEntry has no flag state). Tooltip: "Microsoft Teams: 3 unread" / "…: new activity".
- The dev hotkey Ctrl+Shift+B now cycles 3, 42, flag, 0 through the same path, so it also drives the tray overlay.
- Teams v2 / Outlook source (⚠️): needs a signed-in session. Run `npm start -- --app=teams`, get a chat message, and look at the `pwa4linux: badge …` lines. Teams keeps `source: "title"` until then; Outlook keeps the default `appBadge`.

## Phase 6: Notifications, permissions, calls (1–2 days)

- `permissions.ts`: request and check handlers. Allow-list from config, internal domains only (§3.7). Deny and log everything else.
- Notifications: verify Teams/Outlook notifications appear while the window is hidden. On click, show and focus the window (hook the `Notification` click via the preload or Electron's `notification` events ⚠️).
- `screenshare.ts`: `setDisplayMediaRequestHandler`. On Wayland it uses the portal source directly. On X11 it opens a minimal picker window that lists `desktopCapturer.getSources()` thumbnails.
- **Manual**: Teams test call (camera, mic, screen share) on KDE Wayland, plus one X11 session.

Done (2026-11-29), manual checks still open:
- `policy/permissions.ts` (pure) decides: a permission is granted only if `permissions` lists it, the requesting frame is internal (same allow-list as the URL policy) and so are the pages around it (top-level URL, `embeddingOrigin`). Unknown requesters are denied; unknown context (service-worker checks have no webContents) is skipped. `permissions.ts` installs the request and check handlers on the default session in `ready()`, before the window exists, since Electron grants everything without them. Denials are logged once per permission and origin; grants are logged too in dev.
- Notification click: the preload wraps the main world's `Notification` constructor and adds a click listener (trusted events only) that relays to IPC; `notifications.ts` shows and focuses the sender's window. Notifications shown by a service worker (`registration.showNotification`) bypass the wrapper (⚠️ check whether Teams/Outlook use them).
- Screen share: `screenshare/install.ts` checks `display-capture` with the same rules (`securityOrigin`, frame and top-level URL), then calls `desktopCapturer.getSources`. On Wayland that call runs the portal dialog, so the first source is used. On X11 a modal picker opens over the requesting window: a static `data:` page whose CSP allows no scripts, filled by `picker-preload.ts` with thumbnails and names (as text). Only an offered source id is accepted. Video only (loopback audio is Windows-only); one request at a time; cancel or an empty list rejects the request.

## Phase 7: Protocols & launcher management (1–2 days)

- `protocols.ts`, pure: `msteams:` → `https://teams.microsoft.com/...`; `mailto:` → Outlook compose deeplink with to/cc/bcc/subject/body. Tested.
- Wire the protocols into `process.argv` (first launch) and `second-instance`.
- `desktop-entry.ts`: render `.desktop` text with Name, Exec (`%u`), Icon, `StartupWMClass`, `MimeType=x-scheme-handler/...;`, Categories.
- CLI subcommands:
  - `pwa4linux install <id>…|--all`: write `.desktop` files, install icons into `~/.local/share/icons/hicolor`, run `update-desktop-database`
  - `pwa4linux uninstall <id>`
  - `pwa4linux list`
  - `pwa4linux set-default-mailto outlook`: opt-in. It calls `xdg-mime default …`; the app never takes over a protocol on its own
- **Manual**: click a Teams meeting link in Firefox and the app opens the meeting; click `mailto:` and Outlook compose opens.

Done (2026-11-29). Manual: `install --all` ✅ and `mailto:` → Outlook compose ✅. Still open: a Teams meeting link from Firefox.
- Desktop id stays `pwa4linux-<id>` (decision, §3.4). New config key `demo: true` marks the test apps (`pwademo`, `badgedemo`, `blah`); `install --all` skips them, installing by name still works.
- `protocols.ts` (pure): `findProtocolArg`, `parseMailto` (RFC 6068, `+` stays literal), `resolveProtocolUrl` and `templateProblem` (used by the schema). Placeholders: `{path}`, `{url}`, `{to}`, `{cc}`, `{bcc}`, `{subject}`, `{body}` (§3.9). The resolved URL must be on the app's domains, or the link is ignored and logged. Schemes such as `http`, `https`, `file` and `javascript` are rejected in the config, and so are duplicates.
- New protocol key `open`: `main` (default) loads the link in the main window and shows it, `window` opens a separate window. Outlook's `mailto` uses `window` so the inbox keeps its state. A link launch never starts hidden.
- Links arrive through `process.argv` on the first launch and through `second-instance` later (verified with a `web+demo:` override on pwademo: both navigate, crafted `//evil.example` and `@evil.example` links stay on the app host).
- `main.ts` only dispatches; the app code moved to `app.ts`. Subcommands run in Electron without windows, lock or per-app `userData`, then exit. `commands.ts` gets paths, runtime and a tool runner injected, so it is tested with temp dirs and a fake `xdg-mime`.
- `install`: `.desktop` with `Exec=<launch command> %u`, `MimeType=x-scheme-handler/…;` and `Icon=pwa4linux-<id>`; the SVG goes to `hicolor/scalable/apps`, the PNG next to it to `hicolor/<n>x<n>/apps` (square standard sizes only, otherwise `Icon=` is the file path). Then `update-desktop-database` and `gtk-update-icon-cache` (best effort). Install never sets a default handler.
- `uninstall <id>…|--all` removes the launcher, every icon size and the app's autostart entry; its data in `~/.config/pwa4linux/<id>` stays. `--all` means every installed `pwa4linux-*.desktop`.
- `list` shows each bundled app with installed/demo/autostart flags and its schemes, marking those it is the default for (`xdg-mime query default`).
- `set-default <id> <scheme>` (and `set-default-mailto <id>` from the plan) requires an installed launcher and a configured scheme, runs `xdg-mime default`, and prints the previous default with the command to undo it.
- `dev-launcher.ts`, `npm run launcher` and the identity experiment switch (`PWA4LINUX_SKIP_DESKTOP_NAME`) are gone: `npm start -- install <id>` writes a dev launcher for the checkout.

## Phase 8: Packaging & release (2 days)

- electron-builder config: `linux.target` AppImage, deb, rpm; `executableName: pwa4linux`.
- deb/rpm: an after-install script installs the system-wide `.desktop` files and icons for the bundled apps into `/usr/share/…`.
- AppImage: the user runs `pwa4linux.AppImage install --all`. `Exec` must point at the stable AppImage path; warn if it's in a temp/mount dir.
- `.github/workflows/release.yml`: on tag `v*`, build and attach the artifacts to a GitHub Release.
- README:
  - install steps
  - GNOME extensions (AppIndicator, Dash-to-Dock)
  - auth limitations (FIDO2, Conditional Access)
  - portal/PipeWire requirements
  - how to add your organisation's IdP to `authDomains`

**Done when**: a fresh Fedora VM installs the rpm, runs Teams and Outlook from the app menu, and the full manual checklist passes.

Built (2026-11-29). ✅ rpm on Fedora 45 KDE Plasma Wayland (fresh install on the dev machine, not a VM): Teams and Outlook start from the app menu and run, each taskbar entry shows its own icon, and pinning is separate per app. ✅ The AppImage builds and `install --all` from it works. Still open: the rpm on a fresh Fedora VM (the "done when" check), the deb and AppImage on Ubuntu, and the rest of `docs/manual-tests.md`. The deb/rpm step needs `libxcrypt-compat` on Fedora (electron-builder's bundled fpm) and runs on Ubuntu in CI.
- `packaging/electron-builder.config.ts` (TypeScript, loaded by electron-builder through jiti): AppImage, deb, rpm; `productName` and `executableName` `pwa4linux`, so the runtime lives at `/opt/pwa4linux/pwa4linux`. `npm run dist` builds all three into `release/`, `npm run dist:dir` only the unpacked tree.
- No asar: icon and config paths go to programs outside Electron (tray host, launchers), which can't read an archive.
- Deviation: the deb/rpm don't copy the launchers in an after-install script. `npm run system-files` (`system-files.ts`) writes them at build time into `build/linux/share`, through the same `installLauncher` as `pwa4linux install` with `Exec=/opt/pwa4linux/pwa4linux --app=<id> %u`, and the packages map that directory to `/usr/share` via fpm. The package manager then owns the files, so removal cleans up, and electron-builder's default scripts (the `/usr/bin` link, `chrome-sandbox`, the AppArmor profile, `update-desktop-database`) stay in place. The icon cache is refreshed by the distributions' hicolor triggers. Demo apps and the builder's own `~/.config/pwa4linux` overrides are left out (`loadAppConfig` with no `userDir`).
- The runtime's own `pwa4linux.desktop` gets `NoDisplay=true`; it would only print the missing `--app` error. Its `StartupWMClass` is `pwa4linux-runtime`, not electron-builder's default `pwa4linux`. Every packaged window has the resource name `pwa4linux`, and Plasma's task manager falls back to matching `StartupWMClass` against it, so with the default the rpm grouped Teams and Outlook under this entry: one shared pin and the default taskbar icon. Fixed and verified on KDE Wayland, 2026-11-29.
- CLI: `list` marks package launchers `[system]` (found through `$XDG_DATA_DIRS`), `set-default` accepts them, `install` notes that a user launcher shadows one, and `uninstall` leaves them alone.
- AppImage: launchers run `$APPIMAGE`. `install` warns (and installs anyway) when it sits in `/tmp`, `/var/tmp`, `/dev/shm`, `/run/user` or `os.tmpdir()`, or when a packaged run comes from an AppImage mount without `$APPIMAGE`. The file name carries no version (`pwa4linux-x86_64.AppImage`), so replacing it updates the launchers' target. Autostart entries now use the themed icon name when one is installed, instead of a path into the AppImage mount.
- `npm run build` empties `dist/` first, so files from deleted sources (e.g. `dev-launcher.js`) don't get packaged.
- `.github/workflows/release.yml`: on a `v*` tag that matches `package.json`, run the checks, `npm run dist`, and create a GitHub release with the three packages and `SHA256SUMS`.
- README: install steps per format, GNOME extensions, portal/PipeWire, sign-in limitations, the Ubuntu 24.04 AppImage/AppArmor issue and building releases. The manual checklist is now `docs/manual-tests.md`, with package checks added.

## Phase 9: Later

- Flatpak manifest (flatpak-builder, `flatpak-node-generator`, Electron2 BaseApp, 25.08) and the Flathub policy question for multiple `.desktop` exports (§8).
- `pwa4linux add <url>`: fetch the site's web app manifest and generate a config + icon (the "truly generic" milestone).
- GlobalShortcuts portal (push-to-talk).
- Spell-check languages, zoom per app, download location.
- Optional `libfido2` bridge for security keys (large; only if there's demand).

---

## Tracking open ⚠️ items

| Item (analysis §) | Resolved in |
|---|---|
| Wayland app_id / WM_CLASS derivation (§3.4) | Phase 1: ✅ `setDesktopName` sets both; own taskbar entry + pinning on KDE (2026-11-29), also from the rpm once the runtime entry's `StartupWMClass` was changed (Phase 8). GNOME/X11 in checklist |
| Reverse-DNS desktop id for portals/Flatpak (§3.4) | Phase 7: decided to keep `pwa4linux-<id>`; revisit for Flatpak/GlobalShortcuts (Phase 8/9) |
| `setBadgeCount` without libunity in 45.x (§3.3) | Phase 1: ✅ works on KDE Wayland (2026-11-29) |
| Electron forwards `navigator.setAppBadge` (§3.3) | Phase 5: ✅ yes, count and clear; flag form ignored on Linux. Shimmed anyway for the overlay (2026-11-29) |
| Sign-in lost on restart (§3.8.1) | Fix after 0.1.0: `persistSessionCookies` re-sets session cookies as persistent. ✅ Teams and Outlook survive an immediate restart (KDE Wayland, 2026-11-30). Sign-out sticks. ✅ Still signed in the next morning (reported 2026-12-05). Ships in 0.1.1 |
| Site icons from the web app manifest (§3.10, #15) | After 0.1.1: built. ✅ Teams and Outlook show the site icons in tray, taskbar and menu (dev build, KDE Wayland, 2026-12-06); Outlook adds its manifest link from script, hence the retries. ✅ Also from a locally built rpm, and `siteIcon: false` takes them back (2026-12-06) |
| Teams v2 / Outlook badge source (§3.3, §5.3) | Phase 5: open, needs a signed-in check using the dev badge log |
| Notification click hook | Phase 6: preload `Notification` wrapper → IPC → show/focus. ⚠️ manual check open, and service-worker notifications aren't covered |
| XFCE / COSMIC tray & badge (§3.2, §3.3) | Phase 8: open, VM test with the packages |
| Flatpak D-Bus names for badge (§8), Flathub multi-desktop policy | Phase 9 |
| PWAsForFirefox tray/badge, ms-wrappers activity (§4) | Docs pass: open, not covered by the Phase 8 README |

## Manual Test Checklist (`docs/manual-tests.md`, run per release)

The maintained copy, with the package checks, is `docs/manual-tests.md`.

KDE Wayland (required), GNOME + extensions, X11 session. Before testing with real accounts, run `--app=pwademo` and `--app=badgedemo`. They cover window identity, badge, notifications and external links without a login.

- [ ] Two apps show up as separate taskbar entries with the right icons. Pinning works.
- [ ] Sign-in works for Teams and Outlook. The session survives a restart.
- [ ] External links open in the default browser. SSO stays inside the app.
- [ ] Close → tray; tray Show/Quit work; autostart toggle works.
- [ ] Badge on the taskbar and the tray overlay; it clears at 0.
- [ ] Notifications arrive while hidden; clicking one focuses the app.
- [ ] Teams call: camera, mic, screen share.
- [ ] `msteams:` link from Firefox; `mailto:` → Outlook compose.
- [ ] A second launch focuses the existing window.

## Rough Timeline

Phases 0–1: about 2 days (go/no-go). Phases 2–7: about 7–9 days. Phase 8: about 2 days. **MVP in about 2–2.5 weeks** of focused work.
