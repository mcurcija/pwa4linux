# Manual test checklist

Run this before each release, on the packages from `npm run dist` (or the release draft), not on a checkout. Unit tests cover the pure modules, and everything here touches the desktop.

Environments: **KDE Plasma Wayland** (required), **GNOME** with and without the AppIndicator and Dash-to-Dock extensions, and one **X11** session. Note the environment and version next to each result.

Before using real accounts, run `pwa4linux --app=pwademo` and `pwa4linux --app=badgedemo`. They cover window identity, badges, notifications and external links without a login.

## Packages

- [ ] rpm on a fresh Fedora VM: `sudo dnf install ./pwa4linux-*.rpm`. Teams and Outlook appear in the app menu with their icons. `pwa4linux list` shows `[system]` for both.
- [ ] Removing the rpm (`sudo dnf remove pwa4linux`) removes both launchers, their icons and `/usr/bin/pwa4linux`. `~/.config/pwa4linux` stays.
- [ ] deb on Ubuntu 24.04: install, both apps start from the menu (the AppArmor profile is installed), remove.
- [ ] AppImage in `~/Applications`: `install --all` adds both launchers and they start. `uninstall --all` removes them.
- [ ] AppImage in `~/Downloads` or `/tmp`: `install` warns about the temporary directory.
- [ ] AppImage replaced by a newer file under the same name: the launchers still start it.
- [ ] The runtime's own `pwa4linux.desktop` doesn't show up in the menu, and has `StartupWMClass=pwa4linux-runtime`.
- [ ] Pinning Teams to the taskbar pins only Teams; both taskbar entries show their own icon.

## Apps

- [ ] Two apps show up as separate taskbar entries with the right icons. Pinning works.
- [ ] Sign-in works for Teams and Outlook. The session survives a restart.
- [ ] After the first start (Teams and Outlook, signed in), the tray, the taskbar and the app menu show the site's icon; `~/.config/pwa4linux/<id>/site-icons/` holds the PNGs. With `"siteIcon": false` in `~/.config/pwa4linux/<id>.json`, the next start brings the placeholder back.
- [ ] External links open in the default browser. SSO stays inside the app.
- [ ] Close → tray; tray Show/Quit work; autostart toggle works. The autostart entry shows the app's icon.
- [ ] Badge on the taskbar and the tray overlay; it clears at 0.
- [ ] Notifications arrive while hidden; clicking one focuses the app.
- [ ] Teams call: camera, mic, screen share.
- [ ] `msteams:` link from Firefox; `mailto:` → Outlook compose.
- [ ] A second launch focuses the existing window.

## Results

| Date | Version | Environment | Result / notes |
|---|---|---|---|
| 2026-11-29 | 0.0.1 (pre-release) | Fedora 45, KDE Plasma, Wayland | rpm fresh install: Teams and Outlook start from the menu and run. Separate taskbar entries with their own icons, pinning separate per app (after the `StartupWMClass=pwa4linux-runtime` fix). Not a fresh VM; other items not run yet. |
| 2026-12-05 | main after #12 (dev build) | Fedora 45, KDE Plasma, Wayland | Sign-in: Teams and Outlook stay signed in after an immediate restart (2026-11-30) and the next morning; sign-out sticks (#13). |
| 2026-12-06 | 0.1.1 + site icons (#15), dev build and local rpm | Fedora 45, KDE Plasma, Wayland | Site icons: Teams and Outlook show the downloaded icons in tray, taskbar and menu (Outlook adds its manifest link from script, found by the retries). `"siteIcon": false` in `defaults.json` brings the placeholders back. |
