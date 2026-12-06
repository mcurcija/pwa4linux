import type { BrowserWindow, Session } from 'electron';
import { hostMatches } from './policy/url';
import {
  checkIconPng,
  isStale,
  manifestUrlFrom,
  MAX_ICON_BYTES,
  MAX_MANIFEST_BYTES,
  parseManifestIcons,
  pickIcons,
} from './site-icon';
import {
  readSiteIcons,
  sameIcons,
  touchSiteIcons,
  writeSiteIcons,
  type StoredSiteIcons,
} from './site-icon-store';

// Downloads the icons from the site's web app manifest (issue #15). The decisions are in
// site-icon.ts and the storage in site-icon-store.ts; this only talks to the page and the
// network.

const TIMEOUT_MS = 15_000;

/** Reads the manifest link from the page, in the page itself: it's the page's own claim. */
const MANIFEST_HREF = `(() => {
  const link = document.querySelector('link[rel~="manifest"]');
  return link ? link.href : null;
})()`;

/**
 * GET with the app's session, so its cookies go along (a signed-in manifest such as
 * Outlook's needs them), and at most `max` bytes of body.
 */
async function fetchBytes(
  ses: Session,
  url: string,
  max: number,
  redirect: RequestRedirect,
): Promise<Uint8Array> {
  const res = await ses.fetch(url, {
    credentials: 'include',
    redirect,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const length = Number(res.headers.get('content-length'));
  if (length > max) throw new Error(`larger than ${max} bytes`);
  if (res.body === null) return new Uint8Array();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      throw new Error(`larger than ${max} bytes`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** The icons the manifest lists, one checked PNG per hicolor size it has. */
async function downloadIcons(
  ses: Session,
  manifestUrl: string,
  log: (line: string) => void,
): Promise<Map<number, Uint8Array>> {
  // No redirects: icon paths resolve against the manifest's URL, and Electron's Response
  // doesn't report the URL it was redirected to.
  const text = Buffer.from(
    await fetchBytes(ses, manifestUrl, MAX_MANIFEST_BYTES, 'error'),
  ).toString('utf8');
  const plan = pickIcons(parseManifestIcons(text, manifestUrl));
  const icons = new Map<number, Uint8Array>();
  for (const [size, urls] of plan) {
    for (const url of urls) {
      try {
        const data = await fetchBytes(ses, url, MAX_ICON_BYTES, 'follow');
        const problem = checkIconPng(data, size);
        if (problem === undefined) {
          icons.set(size, data);
          break;
        }
        log(`site icon ${url}: ${problem}`);
      } catch (err) {
        log(`site icon ${url}: ${(err as Error).message}`);
      }
    }
  }
  return icons;
}

export interface SiteIconWatch {
  win: BrowserWindow;
  ses: Session;
  /** The app's own hosts (startUrl and internalDomains), where the manifest must live. */
  domains: readonly string[];
  /** site-icons directory in userData. */
  dir: string;
  /** Called with the stored icons after a download changed them. */
  onChange: (icons: StoredSiteIcons) => void;
  debug: boolean;
}

/** Where a URL is, for logs: origin and path, never the query (it may carry tokens). */
function place(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    return url.origin + url.pathname;
  } catch {
    return rawUrl.slice(0, 100);
  }
}

/**
 * Pauses before looking for the manifest link again. A single-page app may add the link
 * from script after the page has loaded (issue #15: Outlook showed none at load time).
 */
const RETRY_DELAYS_MS = [2_000, 5_000, 10_000, 20_000, 40_000];

/**
 * Once the main window shows one of the app's own pages, reads its manifest link and
 * downloads the icons, unless the stored ones are recent. One download per run: a failure
 * keeps the stored icons and the next start tries again.
 */
export function watchSiteIcon({ win, ses, domains, dir, onChange, debug }: SiteIconWatch): void {
  const stored = readSiteIcons(dir);
  if (!isStale(stored?.meta, Date.now())) return;
  const log = (line: string): void => {
    if (debug) console.log(`pwa4linux: ${line}`);
  };
  const wc = win.webContents;
  let busy = false;
  let done = false;
  let timer: NodeJS.Timeout | undefined;

  const attempt = async (retry: number): Promise<void> => {
    if (busy || done || wc.isDestroyed()) return;
    const url = wc.getURL();
    if (!hostMatches(url, domains)) {
      // A sign-in page: the next load is checked again.
      log(`site icon: waiting, ${place(url)} is not one of the app's pages`);
      return;
    }
    busy = true;
    let again = false;
    try {
      const href: unknown = await wc.executeJavaScript(MANIFEST_HREF);
      if (href === null) {
        again = retry < RETRY_DELAYS_MS.length;
        if (again) log(`site icon: no manifest link on ${place(url)} yet`);
        else console.warn(`pwa4linux: no web app manifest link on ${place(url)}, keeping the icon`);
        return;
      }
      const manifestUrl = manifestUrlFrom(href, domains, hostMatches);
      if (manifestUrl === undefined) {
        console.warn(
          `pwa4linux: ignored manifest link ${place(String(href))}: it must be https on the app's own hosts`,
        );
        done = true;
        return;
      }
      done = true;
      const icons = await downloadIcons(ses, manifestUrl, log);
      if (icons.size === 0) {
        console.warn(`pwa4linux: no usable icon in ${manifestUrl}, keeping the current one`);
        return;
      }
      const meta = { manifestUrl, fetchedAt: Date.now() };
      if (sameIcons(stored, icons)) {
        touchSiteIcons(dir, meta);
        log('site icon: unchanged');
        return;
      }
      const written = writeSiteIcons(dir, icons, meta);
      console.log(`pwa4linux: site icon from ${manifestUrl} (${[...icons.keys()].join(', ')} px)`);
      onChange(written);
    } catch (err) {
      console.warn(`pwa4linux: could not get the site icon: ${(err as Error).message}`);
    } finally {
      busy = false;
      if (again && !done) {
        timer = setTimeout(() => void attempt(retry + 1), RETRY_DELAYS_MS[retry]);
      }
    }
  };

  // A new page starts the look-ups over.
  wc.on('did-finish-load', () => {
    clearTimeout(timer);
    void attempt(0);
  });
  win.on('closed', () => clearTimeout(timer));
}
