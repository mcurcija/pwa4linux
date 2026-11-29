import { app, BrowserWindow, shell } from 'electron';
import { classifyNavigation } from './url';

function openExternal(url: string): void {
  shell.openExternal(url).catch((err: Error) => {
    console.error(`pwa4linux: could not open ${url} externally: ${err.message}`);
  });
}

/**
 * Wires the URL policy into every webContents, popups included (§3.1).
 * `domains` is the allow-list for both popups and navigations: internal plus auth domains.
 */
export function installUrlPolicy(domains: readonly string[]): void {
  app.on('web-contents-created', (_event, wc) => {
    wc.setWindowOpenHandler(({ url }) => {
      // Teams/Outlook open blank popups and navigate them afterwards; will-navigate decides.
      if (url === 'about:blank') return { action: 'allow' };
      const kind = classifyNavigation(url, domains);
      if (kind === 'internal') return { action: 'allow' };
      if (kind === 'external') openExternal(url);
      return { action: 'deny' };
    });

    wc.on('will-navigate', (event, url) => {
      const kind = classifyNavigation(url, domains);
      if (kind === 'internal') return;
      event.preventDefault();
      if (kind === 'external') openExternal(url);
      // A popup that only existed to forward a link: close it.
      const current = wc.getURL();
      if (current === '' || current === 'about:blank') {
        BrowserWindow.fromWebContents(wc)?.close();
      }
    });
  });
}
