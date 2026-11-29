// Pure window state persistence logic: no electron imports.
// Size is restored everywhere, position only on X11: on Wayland the compositor places
// windows and clients can neither read nor set their position (§3.4).

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What window-state.json holds. `x`/`y` are only written on X11. */
export interface WindowState {
  width: number;
  height: number;
  x?: number;
  y?: number;
  maximized: boolean;
}

export interface SizeLimits {
  width: number;
  height: number;
  minWidth: number;
  minHeight: number;
}

/** Bounds to create the window with. `x`/`y` are omitted when the compositor should place it. */
export interface RestoredBounds {
  width: number;
  height: number;
  x?: number;
  y?: number;
  maximized: boolean;
}

const isInt = (v: unknown): v is number => Number.isSafeInteger(v);

/** Validates parsed window-state.json. Anything malformed yields undefined (use defaults). */
export function parseWindowState(data: unknown): WindowState | undefined {
  if (typeof data !== 'object' || data === null) return undefined;
  const d = data as Record<string, unknown>;
  if (!isInt(d.width) || !isInt(d.height) || d.width <= 0 || d.height <= 0) return undefined;
  const state: WindowState = { width: d.width, height: d.height, maximized: d.maximized === true };
  if (isInt(d.x) && isInt(d.y)) {
    state.x = d.x;
    state.y = d.y;
  }
  return state;
}

/**
 * Whether the window runs as a native Wayland client. `ozone` is the `--ozone-platform`
 * switch value ('' when absent). Mirrors Chromium's `auto` choice: Wayland when the session
 * offers it.
 */
export function isWayland(
  ozone: string,
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  if (ozone === 'wayland') return true;
  if (ozone === 'x11') return false;
  return Boolean(env.WAYLAND_DISPLAY) || env.XDG_SESSION_TYPE === 'wayland';
}

function overlap(a: Rect, b: Rect): { width: number; height: number } {
  return {
    width: Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
    height: Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y),
  };
}

// The part of a restored window that must be on screen, so it can still be grabbed.
const MIN_VISIBLE = { width: 100, height: 50 };

/**
 * Bounds for a new window: the saved state if there is one, else the config size.
 * The size is clamped to the config minimum and to the largest work area (a monitor may have
 * been unplugged). The position is kept only with `withPosition` and if enough of the window
 * stays visible on some work area.
 */
export function restoreBounds(
  saved: WindowState | undefined,
  limits: SizeLimits,
  workAreas: readonly Rect[],
  withPosition: boolean,
): RestoredBounds {
  const maxWidth = Math.max(0, ...workAreas.map((a) => a.width));
  const maxHeight = Math.max(0, ...workAreas.map((a) => a.height));
  const clamp = (value: number, min: number, max: number): number =>
    Math.max(min, max > 0 ? Math.min(value, max) : value);

  const width = clamp(saved?.width ?? limits.width, limits.minWidth, maxWidth);
  const height = clamp(saved?.height ?? limits.height, limits.minHeight, maxHeight);
  const bounds: RestoredBounds = { width, height, maximized: saved?.maximized ?? false };

  if (withPosition && saved?.x !== undefined && saved.y !== undefined) {
    const rect = { x: saved.x, y: saved.y, width, height };
    const visible = workAreas.some((area) => {
      const o = overlap(rect, area);
      return o.width >= MIN_VISIBLE.width && o.height >= MIN_VISIBLE.height;
    });
    if (visible) {
      bounds.x = saved.x;
      bounds.y = saved.y;
    }
  }
  return bounds;
}

/** State to persist. `normal` is the un-maximized bounds; the position is dropped on Wayland. */
export function captureState(normal: Rect, maximized: boolean, withPosition: boolean): WindowState {
  const state: WindowState = { width: normal.width, height: normal.height, maximized };
  if (withPosition) {
    state.x = normal.x;
    state.y = normal.y;
  }
  return state;
}
