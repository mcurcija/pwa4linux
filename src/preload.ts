// Preload for the main window (sandboxed, contextIsolation). A sandboxed preload can only
// require('electron'), not our other modules, so this file stays self-contained. It sends
// raw values; badge/install.ts validates and parses them in the main process.

import { contextBridge, ipcRenderer } from 'electron';

/** Must match badge/install.ts. */
const CHANNEL = 'pwa4linux:badge';
const ARG = '--pwa4linux-badge-selector=';

/** How often the DOM source re-reads the selector at most. */
const DOM_THROTTLE_MS = 1000;

/**
 * Replaces navigator.setAppBadge/clearAppBadge in the page's world, so the main process
 * owns the launcher badge and learns the count for the tray overlay (§3.3). Electron
 * would otherwise forward the calls to app.setBadgeCount itself (verified on 45.5),
 * whatever badge.source says. Calls from service workers don't pass through here.
 */
function shimAppBadge(): void {
  contextBridge.executeInMainWorld({
    // Runs in the main world: no closure over this file, only the bridged `relay` argument.
    func: (relay: (value: number | null) => void) => {
      const proto = Navigator.prototype as Navigator & {
        setAppBadge?: unknown;
        clearAppBadge?: unknown;
      };
      if (typeof proto.setAppBadge !== 'function') return;
      Object.defineProperty(proto, 'setAppBadge', {
        configurable: true,
        writable: true,
        value: function setAppBadge(contents?: number): Promise<void> {
          // Number() like WebIDL's unsigned long long conversion; the main process validates.
          relay(contents === undefined ? null : Number(contents));
          return Promise.resolve();
        },
      });
      Object.defineProperty(proto, 'clearAppBadge', {
        configurable: true,
        writable: true,
        value: function clearAppBadge(): Promise<void> {
          relay(0);
          return Promise.resolve();
        },
      });
    },
    args: [(value: number | null) => ipcRenderer.send(CHANNEL, 'appBadge', value)],
  });
}

/** Watches `selector`'s text and sends it when it changes, at most once a second. */
function watchDom(selector: string): void {
  let last: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const read = (): void => {
    timer = undefined;
    let text = '';
    try {
      text = document.querySelector(selector)?.textContent?.trim().slice(0, 100) ?? '';
    } catch {
      // Invalid selector: report nothing rather than throwing on every mutation.
    }
    if (text === last) return;
    last = text;
    ipcRenderer.send(CHANNEL, 'dom', text);
  };
  const schedule = (): void => {
    timer ??= setTimeout(read, DOM_THROTTLE_MS);
  };
  const start = (): void => {
    new MutationObserver(schedule).observe(document.documentElement, {
      subtree: true,
      childList: true,
      characterData: true,
    });
    read();
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
}

shimAppBadge();
const selectorArg = process.argv.find((a) => a.startsWith(ARG));
if (selectorArg !== undefined) watchDom(decodeURIComponent(selectorArg.slice(ARG.length)));
