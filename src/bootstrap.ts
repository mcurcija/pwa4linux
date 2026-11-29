import { app } from 'electron';
import path from 'node:path';
import { desktopId } from './desktop-entry';
import { stripUaTokens } from './user-agent';

/**
 * Per-app setup that must run before app.whenReady() (CLAUDE.md "Startup order").
 * Returns false if another instance of this app already holds the lock.
 */
export function bootstrap(appId: string): boolean {
  // userData first: the single-instance lock is keyed on it (§3.9).
  app.setPath('userData', path.join(app.getPath('appData'), 'pwa4linux', appId));

  // Identity experiment (a). Skipped for experiments (b) and (c), see dev-launcher.ts.
  if (process.env.PWA4LINUX_SKIP_DESKTOP_NAME !== '1') {
    app.setDesktopName(`${desktopId(appId)}.desktop`);
  }

  app.userAgentFallback = stripUaTokens(app.userAgentFallback, app.getName());

  return app.requestSingleInstanceLock();
}
