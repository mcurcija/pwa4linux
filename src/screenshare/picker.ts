// Pure screen-share helpers (§3.6): no electron imports.

/** The parts of a DesktopCapturerSource the picker needs. */
export interface CaptureSource {
  /** `screen:<n>:0` or `window:<xid>:0`. */
  id: string;
  name: string;
  /** Data URL of the thumbnail, or '' when there is none. */
  thumbnail: string;
}

export interface PickerItem extends CaptureSource {
  kind: 'screen' | 'window';
}

/**
 * How to answer a getDisplayMedia request once desktopCapturer has listed the sources:
 * - `portal`: Wayland. getSources() already ran the xdg-desktop-portal dialog, so the
 *   sources are what the user picked. Use the first.
 * - `picker`: X11 lists every screen and window without asking anyone, so show our picker.
 * - `cancel`: nothing to share, e.g. the user cancelled the portal dialog.
 */
export function captureFlow(wayland: boolean, sourceCount: number): 'portal' | 'picker' | 'cancel' {
  if (sourceCount === 0) return 'cancel';
  return wayland ? 'portal' : 'picker';
}

const MAX_NAME = 120;

/**
 * Picker entries: screens first, then windows, in the order desktopCapturer gave them.
 * Window titles come from other apps, so they are trimmed and never treated as HTML (the
 * picker preload sets them with textContent).
 */
export function pickerItems(sources: readonly CaptureSource[]): PickerItem[] {
  const items = sources.map((s, i): PickerItem => {
    const kind = s.id.startsWith('screen:') ? 'screen' : 'window';
    const name = s.name.replace(/\s+/g, ' ').trim();
    return {
      id: s.id,
      kind,
      name:
        name === ''
          ? `${kind === 'screen' ? 'Screen' : 'Window'} ${i + 1}`
          : name.length > MAX_NAME
            ? name.slice(0, MAX_NAME - 1) + '…'
            : name,
      thumbnail: s.thumbnail.startsWith('data:image/') ? s.thumbnail : '',
    };
  });
  return [...items.filter((i) => i.kind === 'screen'), ...items.filter((i) => i.kind === 'window')];
}

/** The picker's answer: one of the offered ids, or undefined for cancel and anything else. */
export function chosenSource<T extends { id: string }>(
  choice: unknown,
  offered: readonly T[],
): T | undefined {
  return typeof choice === 'string' ? offered.find((s) => s.id === choice) : undefined;
}

/**
 * The picker page. Static: the preload fills in the sources it receives over IPC. The CSP
 * allows no scripts at all (the preload is not subject to it) and only data: images.
 */
export const PICKER_HTML = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>Share your screen</title>
<style>
  :root { color-scheme: light dark; font: 14px system-ui, sans-serif; }
  body { margin: 0; display: flex; flex-direction: column; height: 100vh; }
  header { padding: 12px 16px 4px; }
  h1 { font-size: 16px; margin: 0; }
  main { flex: 1; overflow: auto; padding: 8px 16px; }
  h2 { font-size: 13px; font-weight: 600; opacity: .75; margin: 12px 0 6px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 10px; }
  h2:has(+ .grid:empty) { display: none; }
  button.source { display: flex; flex-direction: column; gap: 6px; padding: 6px; text-align: left;
    border: 2px solid transparent; border-radius: 8px; background: color-mix(in srgb, CanvasText 6%, Canvas);
    color: inherit; font: inherit; cursor: pointer; }
  button.source:hover { background: color-mix(in srgb, CanvasText 12%, Canvas); }
  button.source[aria-pressed="true"] { border-color: Highlight; }
  .thumb { width: 100%; aspect-ratio: 16 / 9; object-fit: contain; background: #0003; border-radius: 4px; }
  .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  footer { display: flex; justify-content: flex-end; gap: 8px; padding: 12px 16px; }
  footer button { font: inherit; padding: 6px 16px; }
</style>
</head>
<body>
<header><h1 id="title">Choose what to share</h1></header>
<main>
  <h2 id="screens-label">Screens</h2>
  <div class="grid" id="screens" role="group" aria-labelledby="screens-label"></div>
  <h2 id="windows-label">Windows</h2>
  <div class="grid" id="windows" role="group" aria-labelledby="windows-label"></div>
</main>
<footer>
  <button id="cancel">Cancel</button>
  <button id="share" disabled>Share</button>
</footer>
</body>
</html>
`;
