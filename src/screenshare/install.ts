import {
  BrowserWindow,
  desktopCapturer,
  ipcMain,
  webContents,
  type DesktopCapturerSource,
  type Session,
  type Video,
} from 'electron';
import path from 'node:path';
import type { PermissionGate } from '../policy/permissions';
import { captureFlow, chosenSource, PICKER_HTML, pickerItems } from './picker';

/** Must match screenshare/picker-preload.ts. */
const SOURCES_CHANNEL = 'pwa4linux:picker-sources';
const CHOICE_CHANNEL = 'pwa4linux:picker-choice';

const THUMBNAIL = { width: 320, height: 180 };

export interface ScreenshareOptions {
  appName: string;
  /** Running on Wayland: getSources() goes through the portal dialog (§3.4, §3.6). */
  wayland: boolean;
  /** The permission rules (permissions.ts), applied to `display-capture`. */
  allow: PermissionGate;
}

/** Shows the picker over `sources` and resolves with the chosen one, or undefined. */
function showPicker(
  parent: BrowserWindow | null,
  appName: string,
  sources: DesktopCapturerSource[],
): Promise<DesktopCapturerSource | undefined> {
  const title = `${appName}: choose what to share`;
  const items = pickerItems(
    sources.map((s) => ({
      id: s.id,
      name: s.name,
      thumbnail: s.thumbnail.isEmpty() ? '' : s.thumbnail.toDataURL(),
    })),
  );
  const picker = new BrowserWindow({
    ...(parent ? { parent, modal: true } : {}),
    width: 760,
    height: 560,
    minWidth: 400,
    minHeight: 300,
    title,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'picker-preload.js'),
    },
  });
  const wc = picker.webContents;

  return new Promise((resolve) => {
    let done = false;
    const finish = (source: DesktopCapturerSource | undefined): void => {
      if (done) return;
      done = true;
      ipcMain.off(CHOICE_CHANNEL, onChoice);
      if (!picker.isDestroyed()) picker.close();
      resolve(source);
    };
    const onChoice = (event: Electron.IpcMainEvent, choice: unknown): void => {
      if (event.sender === wc) finish(chosenSource(choice, sources));
    };
    ipcMain.on(CHOICE_CHANNEL, onChoice);
    picker.on('closed', () => finish(undefined));
    wc.on('did-finish-load', () => wc.send(SOURCES_CHANNEL, title, items));
    picker.once('ready-to-show', () => picker.show());
    picker
      .loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(PICKER_HTML))
      .catch((err: Error) => {
        console.error(`pwa4linux: could not open the screen-share picker: ${err.message}`);
        finish(undefined);
      });
  });
}

async function chooseSource(
  frame: Electron.WebFrameMain | null,
  { appName, wayland }: ScreenshareOptions,
): Promise<Video | undefined> {
  const sources = await desktopCapturer.getSources({
    types: ['screen', 'window'],
    // The portal shows its own previews; X11 needs thumbnails for our picker.
    thumbnailSize: wayland ? { width: 0, height: 0 } : THUMBNAIL,
  });
  const flow = captureFlow(wayland, sources.length);
  if (flow === 'cancel') return undefined;
  if (flow === 'portal') {
    const source = sources[0]!;
    return { id: source.id, name: source.name };
  }
  const requester = frame ? webContents.fromFrame(frame) : undefined;
  const parent = requester ? BrowserWindow.fromWebContents(requester) : null;
  const source = await showPicker(parent, appName, sources);
  return source && { id: source.id, name: source.name };
}

/**
 * Answers getDisplayMedia() (§3.6). Electron rejects it unless a handler is installed.
 * Only internal pages with the `display-capture` permission get a source; video only,
 * because loopback audio is Windows-only. One request at a time: a second one while the
 * picker or portal dialog is open is rejected.
 */
export function installScreenshare(ses: Session, options: ScreenshareOptions): void {
  let busy = false;
  ses.setDisplayMediaRequestHandler((request, callback) => {
    const { frame } = request;
    const context = [frame?.url, frame?.top?.url];
    if (busy || !options.allow('display-capture', request.securityOrigin, context)) {
      callback(null);
      return;
    }
    busy = true;
    chooseSource(frame, options)
      .then((video) => callback(video ? { video } : null))
      .catch((err: Error) => {
        console.error(`pwa4linux: screen share failed: ${err.message}`);
        callback(null);
      })
      .finally(() => (busy = false));
  });
}
