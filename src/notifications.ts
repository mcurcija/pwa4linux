import { BrowserWindow, ipcMain } from 'electron';
import { showWindow } from './window';

/** Must match src/preload.ts. */
const NOTIFICATION_CHANNEL = 'pwa4linux:notification-click';

/**
 * Shows and focuses the window whose page created a clicked notification (§3.5). Electron
 * passes web notifications to the desktop's notification service itself; the click only
 * reaches the page, and the page's own window.focus() can't bring a hidden window back.
 */
export function installNotificationClicks(): void {
  ipcMain.on(NOTIFICATION_CHANNEL, (event) => {
    if (event.senderFrame !== event.sender.mainFrame) return;
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) showWindow(win);
  });
}
