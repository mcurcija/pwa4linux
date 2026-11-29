# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

pwa4linux is a generic Electron wrapper that turns web apps (Teams and Outlook first) into separate Linux desktop apps. One shared Electron runtime is launched as `pwa4linux --app=<id>`, and each app gets its own `.desktop` entry, window identity, `userData`, single-instance lock, tray icon and badge. External links open in the user's default browser.

The project is in early development. Work follows the phases in `docs/IMPLEMENTATION_PLAN.md`, and the reasoning behind them is in `docs/INITIAL_ANALYSIS.md`. Section references like "§3.1" in the code or plan point to the analysis. Read the relevant phase and § section before implementing a feature. When a ⚠️ item gets verified, write the result back into the analysis and update the "Tracking open ⚠️ items" table in the plan.

## Commands

```sh
npm start -- --app=teams       # build, then run Electron with apps/teams.json
npm run build                  # tsc -p tsconfig.build.json → dist/ (src only)
npm run typecheck              # tsc --noEmit over src, test and config files
npm run lint
npm run format                 # prettier (Markdown and apps/schema.json are excluded)
npm run schema                 # regenerate apps/schema.json from the zod schema
npm test                       # vitest run
npx vitest run test/cli.test.ts          # a single file
npx vitest run -t 'parses --app'         # tests matching a name
npm run check                  # lint + format:check + typecheck + test (what CI runs)
npm run dist                   # AppImage, deb, rpm into release/ (needs the Electron download)
```

CI (`.github/workflows/ci.yml`) runs on Node 24 and installs with `ELECTRON_SKIP_BINARY_DOWNLOAD=1`. Tests and the build must therefore never need the Electron binary.

## Architecture rules

- **Pure modules vs. Electron wiring:** logic worth testing goes in pure modules that never import `electron`, for example `src/cli.ts`, `src/window-state.ts`, `src/autostart.ts` and the planned `policy/url.ts`, `badge/sources.ts`, `protocols.ts` and `desktop-entry.ts`. Electron modules stay thin and call into them. Only pure modules are unit-tested, under `test/`. Everything that touches the desktop is checked by hand against the checklist at the end of the plan.
- **Startup order matters:** anything that keys per-app state must run before `app.whenReady()`. That covers `app.setPath('userData', …/pwa4linux/<id>)` (before `requestSingleInstanceLock()`), the desktop identity and `app.userAgentFallback`. `--ozone-platform` can't be set from code; it only works on the command line.
- **App configs:** configs live in `apps/<id>.json` at the repo root (not in `dist/`) and are read through `app.getAppPath()`. The zod schema is `src/config/schema.ts` (analysis §5.3). `src/config/load.ts` merges `apps/<id>.json`, `~/.config/pwa4linux/defaults.json` and `~/.config/pwa4linux/<id>.json`; arrays replace except `internalDomains`/`authDomains`, which append. After changing the schema, run `npm run schema` to regenerate `apps/schema.json` (a test checks it).
- **App ids are untrusted input:** they come from argv and become file paths. `parseCli` enforces `^[a-z0-9][a-z0-9-]{0,63}$`, so keep that validation in place.
- **URL policy:** match hosts exactly or by dot-prefixed suffix, never with `includes`/`endsWith(domain)`. Use the same allow-list (internal domains plus auth domains) for popups and navigations. Pass only `http(s):`, `mailto:` and `tel:` to `shell.openExternal`. See §3.1.
- **Desktop integration:** never call `app.setAsDefaultProtocolClient()` automatically. Protocol registration happens through `.desktop` `MimeType=` entries, and taking over a default is an explicit opt-in subcommand.
- **D-Bus:** `dbus-next` was dropped on purpose because it is unmaintained and pulls in vulnerable dependencies. Don't add it back. Use `app.setBadgeCount()` (libunity-free in Electron ≥ 44), a maintained client, or `gdbus` (as `src/tray-host.ts` does).

## Conventions

- TypeScript in strict mode with `noUncheckedIndexedAccess`, compiled by `tsc` with no bundler. `package.json` has no `"type"` field, so the output is CommonJS and relative imports have no file extension.
- Prettier: single quotes, trailing commas, 100 columns.
- The main dev and test environment is Fedora with KDE Plasma on Wayland. Keep the size-only window restore on Wayland, because the compositor controls window position.
