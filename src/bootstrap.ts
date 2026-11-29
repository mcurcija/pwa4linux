import { app } from 'electron';
import path from 'node:path';
import type { AppConfig } from './config/schema';
import { desktopId } from './desktop-entry';
import { stripUaTokens } from './user-agent';

/**
 * Per-app setup that must run before app.whenReady() (CLAUDE.md "Startup order").
 * Returns false if another instance of this app already holds the lock.
 */
export function bootstrap(config: AppConfig): boolean {
  const appId = config.id;
  // userData first: the single-instance lock is keyed on it (§3.9).
  app.setPath('userData', path.join(app.getPath('appData'), 'pwa4linux', appId));

  // Sets both the Wayland app_id and the X11 WM_CLASS (§3.4, verified in Phase 1).
  app.setDesktopName(`${desktopId(appId)}.desktop`);

  // §3.8: before any window exists, so both the HTTP header and navigator.userAgent change.
  const { override, stripTokens } = config.userAgent;
  if (override !== null) app.userAgentFallback = override;
  else if (stripTokens) app.userAgentFallback = stripUaTokens(app.userAgentFallback, app.getName());

  return app.requestSingleInstanceLock();
}
