import { app, BrowserWindow, shell, type WebContents } from 'electron';
import { decideNavigation, decideWindowOpen, isBlank, isSafeExternal } from './url';

function openExternal(url: string): void {
  // classifyNavigation already filters schemes; check again right before the dangerous call.
  if (!isSafeExternal(url)) return;
  shell.openExternal(url).catch((err: Error) => {
    console.error(`pwa4linux: could not open ${url} externally: ${err.message}`);
  });
}

function logBlocked(url: string): void {
  console.warn(`pwa4linux: blocked ${url.length > 200 ? url.slice(0, 200) + '…' : url}`);
}

/**
 * Wires the URL policy into every webContents, popups included (§3.1).
 * `domains` is the allow-list for both popups and navigations: see `allowedDomains`.
 * `will-redirect` is deliberately not guarded: server-side SSO redirects must keep working.
 */
export function installUrlPolicy(domains: readonly string[]): void {
  // Popups opened as about:blank. Only these may be closed by the policy, never the main window.
  const blankPopups = new WeakSet<WebContents>();

  app.on('web-contents-created', (_event, wc) => {
    wc.setWindowOpenHandler(({ url }) => {
      const kind = decideWindowOpen(url, domains);
      if (kind === 'blank' || kind === 'internal') {
        return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true } };
      }
      if (kind === 'external') openExternal(url);
      else logBlocked(url);
      return { action: 'deny' };
    });

    wc.on('did-create-window', (child, { url }) => {
      if (isBlank(url)) blankPopups.add(child.webContents);
    });

    wc.on('will-navigate', (event, url) => {
      const blankPopup = blankPopups.has(wc) && isBlank(wc.getURL());
      const { kind, close } = decideNavigation(url, domains, blankPopup);
      if (kind === 'internal') return;
      event.preventDefault();
      if (kind === 'external') openExternal(url);
      else logBlocked(url);
      if (close) {
        // Not inside the event handler: let the navigation cancel finish first.
        setImmediate(() => {
          if (!wc.isDestroyed()) BrowserWindow.fromWebContents(wc)?.close();
        });
      }
    });
  });
}
