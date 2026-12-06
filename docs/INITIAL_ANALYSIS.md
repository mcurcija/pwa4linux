# pwa4linux — Analysis & Architecture

> **Goal**: A generic, open-source Electron wrapper that turns any web app (PWA) into a proper Linux desktop app: its own launcher entry and window identity, a system tray icon, a taskbar badge, native notifications, protocol handlers, and **external links opened in the user's default browser**. Microsoft Teams and Outlook are the first targets.
>
> Status: analysis / pre-prototype. Last updated 2026-11-27. Items marked **⚠️ verify** are plausible but unconfirmed and must be checked during the prototype spike (§10).

---

## 1. The Problem

Many Linux users prefer Firefox, which cannot install PWAs natively. Chromium-based browsers can install PWAs, but on Linux:

- Links that leave the app's scope open in **that Chromium browser**, not in the user's default browser.
- There is no system tray presence and no "close to tray".
- `navigator.setAppBadge()` shows nothing on Linux.
- Desktop integration (protocol handlers, single instance, window grouping) works only partly.

Microsoft retired the native Teams client for Linux in 2023 and has never shipped Outlook for Linux. Its advice ("use the PWA in Edge/Chrome") runs into every point above.

---

## 2. Capability Matrix

| Feature | Firefox (+PWAsForFirefox) | Chrome/Edge PWA | Electron wrapper |
|---|---|---|---|
| External links → **default** browser | ✅ opt-in setting¹ | ❌ opens in Chrome/Edge | ✅ `shell.openExternal()` |
| System tray / close to tray | ❌ | ❌ | ✅ `Tray` (StatusNotifierItem) |
| Taskbar badge | ❌ | ❌ | ✅ LauncherEntry D-Bus (§3.3) |
| Native notifications | ✅ | ✅ | ✅ (freedesktop Notifications) |
| Protocol handlers (`msteams:`, `mailto:`) | ⚠️ fragile | ✅ | ✅ via `.desktop` `MimeType=` |
| Native Wayland | ✅ | ✅ | ✅ default since Electron 38 |
| Teams/Outlook fully supported engine | ⚠️ Teams calls limited in Firefox | ✅ | ✅ (bundled Chromium) |
| No system Chromium needed | ✅ | ❌ | ✅ |

¹ PWAsForFirefox has a `openOutOfScopeInDefaultBrowser` preference.

---

## 3. Linux Desktop Integration: Details

### 3.1 Opening external URLs in the default browser

`shell.openExternal(url)` runs `xdg-open` (inside Flatpak it goes through the OpenURI portal). That resolves `x-scheme-handler/https` from `mimeapps.list`, so the link opens in the user's default browser.

The hard part is deciding **which URLs count as "inside the app"**. Two pitfalls to avoid:

1. `hostname.includes(o)` / `hostname.endsWith(o)` are unsafe. They match `evilmicrosoftonline.com` and `teams.microsoft.com.attacker.net`. Match the exact host or a dot-prefixed suffix instead.
2. Don't compare navigations only against the start URL's origin. The Microsoft login redirect to `login.microsoftonline.com` would then be sent to the external browser, and **sign-in would break**. Use the same allow-list for both popups and navigations.

Further rules:
- Install the guard on **every** `webContents`, popups included, via `app.on('web-contents-created')`.
- Teams and Outlook often open `about:blank` popups and navigate them afterwards. Allow the blank popup. If its first navigation goes outside the allow-list, open that URL externally and close the popup.
- Pass only `http:`, `https:`, `mailto:` and `tel:` to `openExternal`. That function is a known RCE vector (Electron security checklist #15).
- Organisation IdPs show up in practice: a Teams sign-in with 2FA navigates to `oidc.silverfort.com` (Silverfort), which must stay in the app. Users add it via `authDomains` in `~/.config/pwa4linux/teams.json` (verified 2026-11-29: without it the IdP page opened in the external browser).
- `blob:` URLs are opened by file previews. One whose origin is internal stays in the app; the default browser could not open it anyway. All other blobs are blocked.
- Close a forwarding popup only if it was opened blank (tracked via `did-create-window`), never because some window's URL happens to be empty: the main window must not be closed by the policy.
- Do **not** guard `will-redirect` by default. Server-side SSO redirects to an organisation's own identity provider (Okta, ADFS, …) would break. Let users add such IdP domains in config instead.

```js
// core/url-policy.js
const { shell } = require('electron');
const EXTERNAL_SCHEMES = new Set(['http:', 'https:', 'mailto:', 'tel:']);

function hostMatches(rawUrl, domains) {
  let host;
  try { host = new URL(rawUrl).hostname; } catch { return false; }
  return domains.some(d => host === d || host.endsWith('.' + d));
}

function openExternalSafe(rawUrl) {
  try {
    if (EXTERNAL_SCHEMES.has(new URL(rawUrl).protocol)) shell.openExternal(rawUrl);
  } catch { /* ignore malformed */ }
}

function installUrlPolicy(app, cfg) {
  const internal = [...cfg.internalDomains, ...cfg.authDomains];

  app.on('web-contents-created', (_e, wc) => {
    wc.setWindowOpenHandler(({ url }) => {
      if (url === 'about:blank' || hostMatches(url, internal)) {
        return { action: 'allow' };          // meeting windows, auth popups
      }
      openExternalSafe(url);
      return { action: 'deny' };
    });

    wc.on('will-navigate', (event, url) => {
      if (hostMatches(url, internal)) return;
      event.preventDefault();
      openExternalSafe(url);
      // A popup created only to forward a link: close it
      if (wc.getURL() === '' || wc.getURL() === 'about:blank') wc.close();
    });
  });
}
module.exports = { installUrlPolicy, hostMatches };
```

### 3.2 System tray (StatusNotifierItem)

On Linux, Electron's `Tray` uses StatusNotifierItem over D-Bus. If no SNI host is running, it falls back to XEmbed/GtkStatusIcon, which works on X11 only. SNI does not depend on the display server, so it works the same on X11 and Wayland.

| DE | Tray | Notes |
|---|---|---|
| KDE Plasma | ✅ | Native SNI |
| GNOME (Ubuntu) | ✅ | Ubuntu ships the AppIndicator extension by default |
| GNOME (Fedora, Arch, upstream) | ⚠️ | Needs the "AppIndicator and KStatusNotifierItem Support" extension |
| XFCE | ✅ | Status Notifier plugin |
| Cinnamon, MATE, Budgie | ✅ | |
| COSMIC | ⚠️ verify | |

Corrections and caveats:
- **Context menus are positioned correctly on Wayland.** With SNI the menu is exported over D-Bus (dbusmenu) and the *panel* draws it, not the app.
- The real limit is that **`tray.getBounds()` returns nothing useful on Linux**. A custom popup window (for example a quick-reply flyout) cannot be anchored to the icon.
- **What triggers the `click` event depends on the host.** The SNI spec leaves "activate" undefined: some hosts use left click, others double-click, and GNOME's extension opens the menu. Always put **Show/Hide** and **Quit** in the context menu too.
- **`tray.setTitle()` works on macOS only.** It is no use as a badge fallback on Linux. Draw the count onto the icon instead (§3.3).
- Changes to an individual `MenuItem` take effect only after you call `setContextMenu()` again.

### 3.3 Badges (Unity LauncherEntry D-Bus API)

No XDG or portal standard exists for badges. The de-facto protocol is the `com.canonical.Unity.LauncherEntry.Update` signal, with an `application://<desktop-id>` URI and the properties `count` and `count-visible`.

How `app.setBadgeCount()` behaves depends on the Electron version:
- **Electron < 44**: it only works when `libunity` is installed and loadable. Most current distros don't ship it, so it **fails silently** in many setups.
- **Electron ≥ 44**: it was reworked to emit the LauncherEntry signal directly, with no libunity dependency (per the 44.0.0 release notes). ✅ **Verified 2026-11-29** with Electron 45.5 on Fedora KDE Plasma Wayland, libunity not installed: `app.setBadgeCount(n)` shows the count on the right taskbar entry, as long as `setDesktopName` matches the installed `.desktop` file (§3.4).

**Recommendation**: target Electron ≥ 44 and use `app.setBadgeCount()`. Keep a small fallback that emits the signal itself, in case a regression or a sandbox quirk breaks it. It is behind the config flag `badge.forceDbus` and uses the `gdbus` CLI, not a D-Bus library (`dbus-next` was dropped, see the plan's Decisions):

```sh
gdbus emit --session --object-path /com/canonical/unity/launcherentry/1 \
  --signal com.canonical.Unity.LauncherEntry.Update \
  "'application://pwa4linux-teams.desktop'" "{'count': <int64 3>, 'count-visible': <true>}"
```

The desktop ID must match the installed `.desktop` file name exactly. Set it with `app.setDesktopName()` or the `desktopName` field in `package.json`.

| Launcher | Badge |
|---|---|
| KDE Plasma Task Manager | ✅ native |
| Ubuntu Dock / Dash-to-Dock | ✅ |
| Dash-to-Panel | ✅ |
| Plank, Latte | ✅ |
| Stock GNOME dash | ❌ |
| XFCE panel, COSMIC | ⚠️ verify |

**Fallback that works everywhere**: draw the count onto the tray icon. You don't need `sharp` or `canvas` for this. Either ship pre-rendered PNGs (`1`…`9`, `9+`) and composite them, or render with `OffscreenCanvas` in a hidden renderer and pass the result to `nativeImage.createFromDataURL()`. Also put the count in the tooltip.

**Where the count comes from**, configurable per app:
- `title`: regex over the page title, e.g. `^\((\d+)\)`. ⚠️ verify Teams v2's current title format.
- `appBadge`: the page calls `navigator.setAppBadge()`. ✅ **Verified 2026-11-29** (Electron 45.5, Linux): Electron forwards the Badging API to the app badge. `setAppBadge(5)` makes `app.getBadgeCount()` return 5, `clearAppBadge()` and `setAppBadge(0)` return it to 0, and the no-argument "flag" form leaves the count unchanged. The forwarding has no event, though, so the main process can't learn the count for the tray overlay. pwa4linux therefore replaces `navigator.setAppBadge`/`clearAppBadge` in the page's main world (preload, `contextBridge.executeInMainWorld`) and relays the calls over IPC. This happens whatever `badge.source` is, so only the configured source sets the badge (with `source: "none"` the page can't set one either). Calls from service workers bypass the shim and still reach the launcher through Electron directly.
- `dom`: a CSS selector read by a preload script, as a last resort for apps that expose the count only in the DOM. Outlook may need this (⚠️ verify what Outlook web exposes).

### 3.4 Wayland vs. X11

**Since Electron 38, `--ozone-platform` defaults to `auto`.** Electron runs as a native Wayland app in Wayland sessions, and `ELECTRON_OZONE_PLATFORM_HINT` was **removed**. The Electron team's Wayland tech talk names 38.2 as the first version where this works out of the box. No Wayland detection code is needed. Note that `app.commandLine.appendSwitch('ozone-platform', …)` in `main.js` runs too late to take effect; the platform can only be chosen on the command line.

What still matters:
- Add an escape hatch: a config/CLI option that re-execs with `--ozone-platform=x11` for users who hit compositor bugs.
- **Window identity**: the Wayland `app_id` and the X11 `WM_CLASS` must match the `.desktop` file (`StartupWMClass`). If they don't, the badge, icon and taskbar grouping break. This is the biggest open risk for the shared-runtime model (§5.1).
  - ✅ **Verified 2026-11-29** (Electron 45.5, Fedora KDE Plasma Wayland): calling `app.setDesktopName('pwa4linux-<id>.desktop')` before `ready` sets the Wayland `app_id` to `pwa4linux-<id>` (measured with `WAYLAND_DEBUG=1`, `xdg_toplevel.set_app_id`). With `--ozone-platform=x11` it also sets `WM_CLASS` to `pwa4linux-<id>` (`xprop`). One runtime can therefore give each app its own identity at runtime.
  - Without `setDesktopName`, neither `--class=…` nor `CHROME_DESKTOP=…` changes the Wayland `app_id`: it stays at `package.json` `desktopName` (`pwa4linux`). Don't rely on them.
  - Electron 45's docs for `setDesktopName` recommend a reverse-DNS id, because portals increasingly resolve the app id to a `.desktop` file (GNOME 50 rejects `globalShortcut` binds, `xdg-desktop-portal` ≥ 1.21 refuses sessions for unknown ids). `pwa4linux-<id>` does match an installed `.desktop` file, but a reverse-DNS id such as `io.github.pwa4linux.<id>` may be needed for Flatpak and GlobalShortcuts. **Decided 2026-11-29 (Phase 7): keep `pwa4linux-<id>`.** It works on KDE, and changing it would move pinned entries and autostart files. Revisit when Flatpak or GlobalShortcuts (Phase 8/9) actually require reverse-DNS.
  - ✅ Verified on KDE Plasma Wayland: each app gets its own taskbar entry and pinning works. Still open: GNOME and an X11 session (manual checklist).
- `BrowserWindow.setPosition()` and saved window *positions* don't work on Wayland. Restore the size only.
- Screen sharing goes through `xdg-desktop-portal` + PipeWire (§3.6).
- Global shortcuts (e.g. push-to-talk) need the GlobalShortcuts portal. ⚠️ verify the Electron flag and its status.

### 3.5 Notifications

Electron passes the web `Notification` API through to the freedesktop Notifications service (D-Bus), or to the notification portal under Flatpak. What the wrapper needs to do:
- **Grant the `notifications` permission** with a permission handler (§3.7). Otherwise Teams/Outlook never send any.
- Set **`backgroundThrottling: false`**. Otherwise a window hidden to the tray gets throttled, and messages and notifications arrive late.
- On notification click, show and focus the window.

Implemented in Phase 6: Electron has no main-process event for web notification clicks, so the preload wraps the page's `Notification` constructor and relays trusted `click` events over IPC; the main process then shows and focuses that window. Service-worker notifications (`registration.showNotification`) are not covered (⚠️ verify which kind Teams and Outlook use).

### 3.6 Calls & screen sharing

Electron rejects `getDisplayMedia()` unless the app installs a handler. On Wayland, `desktopCapturer.getSources()` opens the portal picker and returns the source the user chose. On X11 we need a small picker UI of our own.

```js
session.setDisplayMediaRequestHandler(async (_req, cb) => {
  const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
  // Wayland: portal already asked the user → exactly one source.
  // X11: show our own picker over `sources`.
  cb({ video: sources[0] });
});
```

Camera and microphone also need the `media` permission.

Implemented in Phase 6 (`src/screenshare/`): the handler also requires `display-capture` in the config and an internal requester. On X11 the picker always opens, even for a single screen, so a page never captures without the user choosing. Only video is passed; `audio: 'loopback'` is Windows-only.

### 3.7 Permissions & web security

```js
const ALLOWED = new Set(cfg.permissions); // e.g. ["notifications","media","display-capture","clipboard-sanitized-write","fullscreen"]
ses.setPermissionRequestHandler((_wc, perm, cb, details) =>
  cb(ALLOWED.has(perm) && hostMatches(details.requestingUrl, internal)));
ses.setPermissionCheckHandler((_wc, perm, origin) =>
  ALLOWED.has(perm) && hostMatches(origin, internal));
```

Implemented in Phase 6 (`src/policy/permissions.ts`, `src/permissions.ts`). Besides the requesting frame, the top-level page and the embedding origin must be internal too, so an internal iframe inside a foreign page gets nothing. Without these handlers Electron grants every permission, so they are installed before the first window is created.

Baseline `webPreferences`: `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`. Keep the preload minimal: badge/DOM hooks only, exposed through `contextBridge`.

### 3.8 Authentication (the real risk for M365)

- Password sign-in, MFA push and TOTP work, because it's normal Chromium.
- **FIDO2 security keys / passkeys do not work in Electron on Linux.** Chromium's WebAuthn UI (PIN entry, account picker) lives in `chrome/`, which Electron doesn't include (electron/electron#24573). Linux has no platform authenticator either. teams-for-linux has a research page on implementing this. Plan: document the limitation. A later option is a native bridge using `libfido2`, which is significant work.
- **Conditional Access / Intune "compliant device"** policies need the Microsoft Identity Broker on Linux. teams-for-linux has an Intune SSO integration worth studying. Tenants that require it will block a plain wrapper.
- **User agent**: Teams/Outlook may degrade or block an unknown UA. Remove the `Electron/x` and `<app>/x` tokens globally with `app.userAgentFallback` before any window is created. That changes both the HTTP header and `navigator.userAgent`, which rewriting headers in `onBeforeSendHeaders` does not. Allow a per-app override (e.g. an Edge UA string) in config.

```js
app.userAgentFallback = app.userAgentFallback
  .replace(/\sElectron\/\S+/, '')
  .replace(new RegExp(`\\s${app.getName()}/\\S+`), '');
```

### 3.8.1 Keeping the sign-in across restarts

Found 2026-11-30 (issue #13): after a quit and an immediate restart, Teams and Outlook asked for the password and 2FA again. Electron drops **session cookies** (no expiry) on quit, and Chrome only keeps them through "Continue where you left off", which Electron lacks. Microsoft depends on them twice: the Entra ID session itself is the session cookie `ESTSAUTH` (`ESTSAUTHPERSISTENT` only remembers the account for the picker when "Stay signed in?" is hidden or answered No), and msal-browser v4 encrypts its Local Storage token cache with a key kept in a session cookie, so the cached tokens are unreadable after a restart.

Fix (`src/session-cookies.ts`, wired in `installWebHandlers()`): with `persistSessionCookies: true` (set for Teams and Outlook), every session cookie set on an allowed domain (internal plus auth domains, matched as in §3.1) is set again with `cookies.set()` and an expiry of now + 30 days, keeping `secure`, `httpOnly`, `sameSite` and `path`. Host-only and `__Host-` cookies are set without `domain`. The copy is persistent, so its own `changed` event is ignored. When the site removes a session cookie (sign-out), the copy is removed again, in case our `set` was still in flight. Cookies on parent domains outside the allow-list are not touched.

Trade-off: a tenant that chose "never keep the browser session" (KMSI off, or Conditional Access "persistent browser session: never") is overridden on this client, as Chrome's session restore does. Server-side limits such as sign-in frequency still apply. That is why it is an explicit per-app option. ✅ Verified 2026-11-30 on KDE Wayland with Teams and Outlook (dev build): the session survives an immediate restart. The 0.1.0 rpm restarted signed in as well, but only because it shares the profile with cookies the dev build had saved; without the fix it would lose them again once Microsoft issues new ones. Signing out and restarting leaves the app signed out. ✅ A restart the next morning stays signed in too (reported 2026-12-05), after Microsoft's own session cookies would have expired. In a dev run, `session cookie set <name>` lines show which cookies were persisted (names only).

### 3.9 Single instance, protocol handlers, autostart

- **Single instance per app**: Electron's lock is keyed on the `userData` directory. Call `app.setPath('userData', …/pwa4linux/<appId>)` **before** `requestSingleInstanceLock()`. Each wrapped app then gets its own instance, cookies and storage, even on a shared runtime.
- **Protocol handlers**: declare them in the `.desktop` file (`MimeType=x-scheme-handler/msteams;` and `Exec=… %u`). Don't call `app.setAsDefaultProtocolClient()` on every launch: it silently takes over the user's defaults and doesn't work in Flatpak anyway. Handle the URL in **both** places: `process.argv` on first launch and the `second-instance` event later.
- Map protocols to URLs through templates in config, e.g.:
  - `msteams:/l/meetup-join/…` → `https://teams.microsoft.com/l/meetup-join/…`
  - `mailto:a@b?subject=x` → `https://outlook.office.com/mail/deeplink/compose?to=a@b&subject=x`
- Implemented in Phase 7 (`src/protocols.ts`). Template placeholders: `{path}` (what follows `scheme:` as an absolute path; the authority of `scheme://host/…` is dropped), `{url}` (the whole link, percent-encoded) and, for `mailto:`, `{to}`, `{cc}`, `{bcc}`, `{subject}`, `{body}` (RFC 6068, decoded, then percent-encoded). Placeholders may not appear in the template's host, and a resolved URL that leaves the app's domains is refused, so a crafted link can't load a foreign page inside the app. A protocol's `open: "window"` opens the link in a window of its own (Outlook compose) instead of the main window. ✅ Verified 2026-11-29 on KDE Wayland: a `mailto:` link opens Outlook's compose deeplink.
- **Autostart**: Electron's `setLoginItemSettings` doesn't support Linux. Write `~/.config/autostart/<id>.desktop` ourselves, or use the Background portal under Flatpak. Combine with `startInTray`.

```js
app.setPath('userData', path.join(app.getPath('appData'), 'pwa4linux', cfg.id));
if (!app.requestSingleInstanceLock()) { app.quit(); return; }

const fromArgv = argv => argv.find(a => cfg.protocols.some(p => a.startsWith(p.scheme + ':')));
app.on('second-instance', (_e, argv) => {
  const u = fromArgv(argv);
  if (u) win.loadURL(resolveProtocolUrl(u, cfg));
  win.show(); win.focus();
});
app.whenReady().then(() => {
  createWindow(fromArgv(process.argv) ? resolveProtocolUrl(fromArgv(process.argv), cfg) : cfg.startUrl);
});
```

---

### 3.10 App icons from the site's web app manifest

Issue #15, 2026-12-05. The bundled Teams and Outlook icons are placeholders: the repo and the packages must not carry Microsoft's logos. With `siteIcon: true` (set for Teams and Outlook), the running app downloads the icons the site's manifest lists, on the user's machine, as Chrome and Edge do when they install a PWA.

- **What the sites serve (2026-12-05, signed out):** Teams' `https://teams.cloud.microsoft/manifest.json` is public and lists PNGs with purpose `any` (16–512 px, also 144 and 150) and `maskable` (128–1024 px), plus an `.ico` that claims to be a 256 px `image/png`. The server answers 404 to clients without a browser user agent. Outlook answered HTTP 417 or an empty body to every signed-out request. ✅ Signed in (dev build, KDE Wayland, 2026-12-06): Outlook's page has no manifest link when it finishes loading; its script adds `https://outlook.cloud.microsoft/mail/manifests/pwa.json?culture=de` later, with PNGs at 48, 64, 128, 192, 256 and 512 px. So after a load without a link the app looks again after 2, 5, 10, 20 and 40 s.
- **Choice (`src/site-icon.ts`):** only `https:` PNGs (by `type`, or by extension without one; a non-PNG extension is skipped whatever `type` says), square, exact hicolor sizes (nothing is rescaled). `any` icons win; `maskable` ones fill the square with background and Linux shows them uncropped, so they are only used when there is nothing else. Each file must be a PNG of exactly the announced size and at most 1 MiB.
- **Download (`src/site-icon-fetch.ts`):** after the main window loads one of the app's own pages (startUrl host and `internalDomains`, not the sign-in hosts), the page's `link[rel~=manifest]` is read. The manifest must be `https:` on those hosts. It and the icons are fetched with `session.fetch` and `credentials: 'include'`, so the app's cookies and user agent go along. The manifest is fetched without redirects, because Electron's `Response.url` is wrong after one and icon paths resolve against it; the icons may redirect (they come from a CDN, e.g. `teams.public.onecdn.static.microsoft`). One attempt per start; the stored icons are checked again after 7 days.
- **Storage (`src/site-icon-store.ts`):** `<userData>/site-icons/<n>.png` and `meta.json`, replaced as a whole set.
- **Desktop (`applySiteIcons` in `src/launchers.ts`):** the PNGs go into `~/.local/share/icons/hicolor/<n>x<n>/apps/pwa4linux-<id>-site.png`. A name of its own is needed because icon lookup takes an exact size match from any base dir first and the package's `scalable/pwa4linux-<id>.svg` matches every size, so it would win at sizes the site doesn't provide (Teams has no 22, 24 or 96). A launcher from `pwa4linux install` gets its `Icon=` changed in place. With only the package's launcher, a user copy with the new `Icon=` is written (`X-Pwa4linux-Copied-From`, refreshed from the package's file on every start, `TryExec` so menus hide it once the package is gone). `siteIcon: false` removes the icons and the copy again. The tray and, on X11, the window icon use the 256 px PNG (or the nearest).
- ✅ Teams and Outlook (dev build, KDE Wayland, 2026-12-06): the tray, the taskbar and the menu show the downloaded icons. `session.fetch` sends the app's user agent, or Teams' manifest would have returned 404. ✅ Also with a locally built 0.1.1 rpm (Fedora 45, KDE Plasma Wayland, 2026-12-06): both apps download their icons on the first start, and `"siteIcon": false` in `defaults.json` brings the placeholders back.

## 4. Existing Projects

| Project | Stack | Status | Scope | What to learn / gap |
|---|---|---|---|---|
| [teams-for-linux](https://github.com/IsmaelMartinez/teams-for-linux) | Electron | ✅ active | Teams only | **Best reference.** Tray, badge, Wayland screen share, Intune SSO, UA handling, MQTT. Not generic. |
| [ms-wrappers](https://github.com/0xfcmartins/ms-wrappers) | Electron | ⚠️ verify activity | Teams + Outlook (snap `outlook-ew`) | URL policies, window state. Not generic. |
| [MS-365-Electron](https://github.com/agam778/MS-365-Electron) | Electron | ⚠️ verify | Office web apps | Multi-app M365 wrapper |
| [outlook-for-linux](https://github.com/randykinne/outlook-for-linux) | Electron | ⚠️ likely unmaintained | Outlook | Fork of teams-for-linux |
| [PWAsForFirefox](https://github.com/filips123/PWAsForFirefox) | Firefox + Rust | ✅ active | Any PWA | Separate profiles, `.desktop` files, **can** open out-of-scope URLs in the default browser. No tray/badge (⚠️ verify). Flatpak/Snap Firefox support limited. Same Firefox limits for Teams calls. |
| [Ferdium](https://github.com/ferdium/ferdium-app) | Electron | ✅ active | Many services in **one** window | Hibernation, recipes. Different model (hub vs. separate apps). |
| GNOME Web (Epiphany) web apps | WebKitGTK | ✅ active | Any site | Separate apps, external links go to the default browser, but WebKitGTK is a weak engine for Teams/Outlook |
| Linux Mint WebApp Manager | Browser profiles | ✅ active | Any site | Launchers only, no tray/badge |
| [Pake](https://github.com/tw93/Pake) | Tauri / WebKitGTK | ✅ active | Any site | Small binaries. Teams/Outlook don't officially support WebKitGTK, and calls/screen share are unreliable. |
| [Nativefier](https://github.com/nativefier/nativefier) | Electron | ❌ archived 2023 | Any site | Historical only |
| Wavebox, ToDesktop | — | 💰 commercial | — | — |

**Gap pwa4linux fills**: it's **generic** (config, not a fork per app). Each PWA becomes a **separate OS-level app** with its own launcher, window identity, tray icon and badge. It routes external links to the **default browser**, and the whole thing is **one maintained codebase**.

---

## 5. Architecture

### 5.1 Key decision: shared runtime vs. one binary per app

Building **one Electron binary per app** means 100–300 MB per app, N copies of Chromium to keep patched, and N packages to publish. The alternative works the way Chrome PWAs and PWAsForFirefox do:

| | **A. Shared runtime + per-app launchers** (recommended) | B. One build per app |
|---|---|---|
| Disk / updates | One Electron, one security update | N × Electron, N updates |
| Adding a new PWA | Drop in a config (later: `pwa4linux add <url>` reads the web manifest) | Rebuild and repackage |
| Window identity / badge | Must set WM_CLASS / app_id per app at runtime. ⚠️ **main risk**, needs a spike | Trivial: each binary has its own name |
| Flathub | One app (`io.github.pwa4linux`) that exports several `.desktop` files. ⚠️ verify Flathub policy | One Flathub app per wrapper (simple story for users) |

**Recommendation**: build A, launched as `pwa4linux --app=teams`, with each app getting its own `.desktop` file, icon, `userData` and single-instance lock. Keep B as a later build target (`build-one.js`) that bakes one config into a standalone package. It reuses the same core, so it's cheap to add once A works.

```mermaid
flowchart LR
  subgraph Launchers[".desktop launchers"]
    T["pwa4linux-teams.desktop<br/>Exec=pwa4linux --app=teams %u"]
    O["pwa4linux-outlook.desktop<br/>Exec=pwa4linux --app=outlook %u"]
  end
  T --> RT
  O --> RT
  subgraph RT["pwa4linux runtime (one Electron)"]
    CFG["config loader<br/>(apps/*.json + user overrides)"] --> MAIN["main.js<br/>userData, single-instance, identity"]
    MAIN --> WIN["window.js"]
    MAIN --> URL["url-policy.js → xdg-open / portal"]
    MAIN --> TRAY["tray.js (SNI)"]
    MAIN --> BADGE["badge.js (LauncherEntry)"]
    MAIN --> PERM["permissions.js + screenshare"]
    MAIN --> PROTO["protocols.js"]
  end
```

### 5.2 Project structure

```
pwa4linux/
├── src/
│   ├── main.js            # arg parsing, userData, single-instance, lifecycle
│   ├── config.js          # load + validate (JSON Schema) + merge defaults/user overrides
│   ├── window.js          # BrowserWindow factory, state persistence (size only on Wayland)
│   ├── url-policy.js      # §3.1
│   ├── tray.js            # §3.2
│   ├── badge.js           # §3.3 (setBadgeCount + dbus fallback + tray icon overlay)
│   ├── permissions.js     # §3.6, §3.7
│   ├── protocols.js       # §3.9 URL templates
│   ├── user-agent.js      # §3.8
│   └── preload.js         # minimal badge/DOM hooks via contextBridge
├── apps/
│   ├── teams.json  + icons/teams.svg
│   ├── outlook.json + icons/outlook.svg
│   └── _schema.json
├── packaging/
│   ├── desktop/           # .desktop templates
│   └── flatpak/           # flatpak-builder manifest
├── scripts/
│   ├── install-launchers.js  # writes ~/.local/share/applications/*.desktop + icons
│   └── build-one.js          # (later) standalone per-app build
└── package.json
```

Tooling: plain Node/JS (or TypeScript via `tsc`) with **electron-builder**. No webpack/Forge template is needed, because the app has no renderer UI of its own.

### 5.3 App config schema

```json
{
  "id": "teams",
  "name": "Microsoft Teams",
  "startUrl": "https://teams.cloud.microsoft/",
  "icon": "icons/teams.svg",
  "internalDomains": ["teams.microsoft.com", "teams.cloud.microsoft", "teams.live.com"],
  "authDomains": ["login.microsoftonline.com", "login.microsoft.com", "login.live.com"],
  "userAgent": { "stripTokens": true, "override": null },
  "permissions": ["notifications", "media", "display-capture", "clipboard-sanitized-write", "fullscreen"],
  "window": { "width": 1280, "height": 800, "minWidth": 800, "minHeight": 600, "rememberSize": true },
  "tray": { "enabled": true, "closeToTray": true, "startInTray": false },
  "badge": { "source": "title", "pattern": "^\\((\\d+)\\)", "trayOverlay": true },
  "protocols": [
    { "scheme": "msteams", "template": "https://teams.microsoft.com{path}" }
  ],
  "autostart": false,
  "persistSessionCookies": true
}
```

Teams web moved to `teams.cloud.microsoft`: with the old `teams.microsoft.com/v2/` start URL, Teams shows a banner "Teams has a new URL: teams.cloud.microsoft" (seen 2026-11-29). `teams.microsoft.com` stays in `internalDomains` for old links and redirects.

Outlook differs mainly in `startUrl` (`https://outlook.office.com/mail/`), `internalDomains` (`outlook.office.com`, `outlook.office365.com`, `outlook.cloud.microsoft`, `outlook.live.com`), `badge.source` (⚠️ verify) and a `mailto` protocol template.

Users can override any key in `~/.config/pwa4linux/<id>.json`. The usual reason is adding their organisation's IdP to `authDomains`. Settings for all apps, such as an IdP used by Teams and Outlook alike, go in `~/.config/pwa4linux/defaults.json`. Objects are merged key by key and arrays replace, except the domain lists, which are appended. The zod schema in `src/config/schema.ts` validates the merged result; `apps/schema.json` is generated from it for editor completion.

---

## 6. Technology Stack

| Component | Choice | Notes |
|---|---|---|
| Runtime | Electron, latest stable, **≥ 44** | Native Wayland (≥ 38), libunity-free badges (≥ 44) |
| Tray | `Tray` | SNI on Linux |
| Badge | `app.setBadgeCount()` + `gdbus` fallback + tray icon overlay | §3.3 |
| Notifications | Web Notification API, passed through by Electron | Needs the permission grant |
| Screen share | `setDisplayMediaRequestHandler` + portal/PipeWire | §3.6 |
| Packaging | electron-builder (AppImage, deb, rpm) + flatpak-builder manifest | §8 |
| Config validation | zod, with JSON Schema generated from it | Changed from `ajv` in the plan |

---

## 7. Known Limitations & Mitigations (for the README)

| Limitation | Cause | Mitigation |
|---|---|---|
| No tray on stock GNOME (non-Ubuntu) | No SNI host | Document the AppIndicator extension. The tray stays optional and the app works without it. |
| No badge on stock GNOME dash | No LauncherEntry support | Document Dash-to-Dock/Dash-to-Panel. Tray icon overlay as fallback. |
| Tray click behaviour varies | SNI "activate" isn't defined by the spec | Show/Hide in the context menu |
| No popups anchored to the tray | `tray.getBounds()` unavailable on Linux | Don't design features around it |
| FIDO2 keys / passkeys | No WebAuthn UI in Electron on Linux | Document it; use the authenticator app or MFA push. A libfido2 bridge is a possible later option. |
| Conditional Access (compliant device) | Needs Microsoft Identity Broker / Intune | Study the teams-for-linux Intune integration; document it |
| Wayland window position not restored | Compositor controls placement | Restore size only |
| Late notifications when hidden | Background throttling | `backgroundThrottling: false` |
| UA-based blocking or degraded features | "Electron" in the UA | Strip tokens with `userAgentFallback`; per-app override |
| Screen share fails | Missing portal/PipeWire | Document `xdg-desktop-portal-{gnome,kde,wlr}` + PipeWire |
| Flatpak D-Bus access | Sandbox | Declare names in `finish-args` (§8) |

---

## 8. Packaging

- **AppImage / deb / rpm** via electron-builder for early adopters. The deb/rpm install the runtime plus the launchers for the bundled apps.
  - Implemented in Phase 8: the launchers are generated at build time and shipped as package-owned files in `/usr/share/applications` and `/usr/share/icons/hicolor`, rather than copied by an after-install script. The AppImage writes them per user with `pwa4linux.AppImage install --all`, pointing at `$APPIMAGE`.
  - The runtime's own `pwa4linux.desktop` (from electron-builder) must not have `StartupWMClass=pwa4linux`. Packaged windows have the resource name `pwa4linux`, and Plasma's task manager falls back to matching `StartupWMClass` against it, so every app was grouped under the runtime entry. It is `pwa4linux-runtime` now. ✅ Verified 2026-11-29 with the rpm on KDE Plasma Wayland: separate icons and pins.
  - ⚠️ Ubuntu ≥ 24.04 restricts unprivileged user namespaces through AppArmor, so Electron AppImages fail to start their sandbox there. The deb installs electron-builder's AppArmor profile. Verify both on an Ubuntu VM.
- **Flatpak / Flathub**: Flathub builds from a **flatpak-builder manifest from source**, with npm dependencies vendored offline through `flatpak-node-generator`. It doesn't accept electron-builder's flatpak output. Base it on `org.electronjs.Electron2.BaseApp` and the current Freedesktop runtime (**25.08**).

```yaml
finish-args:
  - --share=network
  - --share=ipc
  - --socket=wayland
  - --socket=fallback-x11
  - --socket=pulseaudio
  - --device=all                              # webcam (+ hidraw if FIDO is ever added)
  - --talk-name=org.freedesktop.Notifications
  - --talk-name=org.kde.StatusNotifierWatcher # tray
  - --talk-name=com.canonical.Unity           # badge (⚠️ verify what is actually needed to emit the signal)
```

---

## 9. Differentiation (summary)

1. **teams-for-linux / ms-wrappers / outlook-for-linux**: each supports one app (or a fixed set). A new PWA means a new project.
2. **PWAsForFirefox**: generic and supports the default browser, but has no tray/badge and inherits Firefox's limits for Teams calls.
3. **Ferdium**: one hub window, not separate desktop apps.
4. **Epiphany / Pake**: WebKitGTK, which is a weak engine for Microsoft 365.
5. **pwa4linux**: generic, config-driven, one desktop app per PWA, full integration, one shared runtime.

---

## 10. Next Steps

1. **Spike (de-risk first, about 1–2 days)**: one Electron ≥ 44 runtime started twice with `--app=teams` / `--app=outlook`. Verify on KDE + GNOME (Wayland and X11):
   - separate taskbar entries with the correct icons (WM_CLASS / app_id ↔ `.desktop`),
   - badges via `setBadgeCount` on both,
   - Teams + Outlook sign-in with a work tenant, notifications while hidden, a call with screen share.
   Then resolve the remaining **⚠️ verify** items.
2. Config loader + JSON Schema + user overrides.
3. `url-policy.js` with unit tests for `hostMatches` and the about:blank popup flow.
4. Tray + close-to-tray + autostart.
5. Badge: sources (`title`, `appBadge`, `dom`), D-Bus fallback, tray overlay.
6. Permissions, screen-share handler, UA handling.
7. Protocol handlers (`msteams:`, `mailto:`) + `install-launchers.js`.
8. Packaging: AppImage/deb/rpm, then a Flatpak manifest.
9. README: GNOME extensions, auth limitations, portal requirements.
10. Later: `pwa4linux add <url>`, which builds a config from the site's web app manifest. This is where the project becomes truly generic.

