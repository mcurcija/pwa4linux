# Issue: Microsoft sign-in does not survive a restart

- **Status:** fixed in code (`persistSessionCookies`, `src/session-cookies.ts`, analysis §3.8.1). Verified 2026-11-30: Teams and Outlook (dev build) stay signed in after an immediate restart, and stay signed out after sign-out and a restart. Still open: next morning
- **Found:** 2026-11-30, manual checklist item "Sign-in works for Teams and Outlook. The session survives a restart." (`docs/manual-tests.md`)
- **Environment:** pwa4linux 0.1.0 rpm (`/opt/pwa4linux`), Fedora KDE Plasma on Wayland, work/school (Entra ID) account with Seamless SSO (`autologon.microsoftazuread-sso.com`)

## Symptom

Sign in to Teams, quit from the tray ("Quit") and start Teams again. Teams shows the account picker, then asks for the password and 2FA. Outlook behaves the same way.

Reproduced on 2026-11-30. The journal shows Teams started at 08:22:02, the user signed in, quit at 08:24:40, started again at 08:24:44 and had to sign in again, with only 4 seconds between quit and restart. This rules out a time-based tenant policy (sign-in frequency) as the cause.

## What was ruled out

- **Profile path:** each app uses its own `~/.config/pwa4linux/<id>/` (`src/bootstrap.ts`), and it stays the same between runs.
- **Unclean shutdown:** tray Quit calls `app.quit()` (`src/tray.ts`). Both apps exited cleanly, there are no Crashpad dumps, and the Cookies DB and Local Storage were written before quitting.
- **Cookie encryption / keyring:** cookies are stored unencrypted (`encrypted_value` empty), so a KWallet or keyring mismatch can't make them unreadable.
- **Persistent cookies:** `.login.microsoftonline.com ESTSAUTHPERSISTENT` is on disk (`is_persistent=1`, expires 2027-02) and is re-issued at every start. Local Storage for `teams.cloud.microsoft` is on disk too.

## Root cause

Electron drops **session cookies** (cookies with no expiry date) on quit. Chrome would bring them back on reopen if "Continue where you left off" is turned on, but Electron has no such setting. Microsoft's sign-in depends on session cookies in two places:

1. **The sign-in session (`ESTSAUTH`).** The real Entra ID session lives in the session cookie `ESTSAUTH`, which is never written to the Cookies DB. If "Stay signed in?" (KMSI) is hidden by the tenant or answered No, `ESTSAUTHPERSISTENT` only remembers the account for the picker and doesn't keep the user signed in. That matches the symptom: the picker knows the account, then the password and 2FA are asked again.
2. **The MSAL token cache.** Teams uses msal-browser with cache schema `msal.2.*` in Local Storage. The token entries are encrypted: the entries hold only `nonce`, `data` and `lastUpdatedAt` fields, with no readable token fields. As far as we know, msal-browser v4 keeps the key for that encryption in a session cookie (`msal.cache.encryption`), so the tokens don't outlive the browser session. After a restart the encrypted entries are still on disk, but Teams can't read them, so it has to sign in interactively.

Why the restart on 2026-11-29 at 20:59 seemed to work is unclear. Most likely the Microsoft cookies happened to still be valid then. It isn't evidence that persistence works.

### Still to confirm

- Did Microsoft show "Stay signed in?" when signing in, and what was the answer? If it never appears, the tenant has turned KMSI off, and keeping session cookies is the only way to stay signed in.
- Check that the session cookies named above are present in memory before a quit (e.g. a debug log of `session.defaultSession.cookies.get({})` filtered to `session: true`).

## Proposed fix

Keep session cookies across restarts, the way Chrome's "Continue where you left off" does:

- Listen to `session.defaultSession.cookies.on('changed')`. When a cookie with `session: true` is set on an allowed domain (internal domains and auth domains, matched as in `policy/url.ts`), store it again with `cookies.set()` and an `expirationDate` (for example now + 30 days), keeping its other attributes unchanged. Chromium then saves it to the Cookies DB.
- Keep `secure`, `httpOnly`, `sameSite` and `path`. For host-only cookies (and `__Host-` cookies), leave `domain` out and build the `url` from the host. The re-set cookie is persistent, so its own `changed` event is ignored and there is no loop.
- Keep the decision logic (which cookie, which expiry, building the `cookies.set` details) in a pure module, e.g. `src/session-cookies.ts`, with unit tests. The Electron wiring stays a thin call in `installWebHandlers()` (`src/app.ts`), before the first page loads.
- Add a config option `persistSessionCookies` (boolean) to `src/config/schema.ts`, set it to true in `apps/teams.json` and `apps/outlook.json`, and run `npm run schema`.

### Trade-off

If an organization chose "never keep the browser session" on purpose (KMSI off, or Conditional Access "persistent browser session: never"), this gets around that choice on the client, just as Chrome's session restore does. Server-side limits such as sign-in frequency still apply. That is why it should be an explicit per-app option, written down in the analysis (new § under §3), rather than hidden behaviour.

## Follow-ups once fixed

- Write the result back into `docs/INITIAL_ANALYSIS.md` and add a row to "Tracking open ⚠️ items" in `docs/IMPLEMENTATION_PLAN.md`.
- Re-run the checklist item: an immediate restart, and a restart the next morning.
