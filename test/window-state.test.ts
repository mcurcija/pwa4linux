import { describe, expect, it } from 'vitest';
import { captureState, isWayland, parseWindowState, restoreBounds } from '../src/window-state';

const limits = { width: 1280, height: 800, minWidth: 800, minHeight: 600 };
const fullHd = { x: 0, y: 0, width: 1920, height: 1040 };
const right = { x: 1920, y: 0, width: 2560, height: 1400 };

describe('parseWindowState', () => {
  it('accepts a valid state', () => {
    expect(parseWindowState({ width: 1000, height: 700, x: 10, y: 20, maximized: true })).toEqual({
      width: 1000,
      height: 700,
      x: 10,
      y: 20,
      maximized: true,
    });
  });

  it('drops a partial position and defaults maximized', () => {
    expect(parseWindowState({ width: 1000, height: 700, x: 10 })).toEqual({
      width: 1000,
      height: 700,
      maximized: false,
    });
  });

  it.each([null, 'x', [], {}, { width: 0, height: 700 }, { width: 1.5, height: 700 }])(
    'rejects %j',
    (data) => {
      expect(parseWindowState(data)).toBeUndefined();
    },
  );
});

describe('isWayland', () => {
  it('follows an explicit --ozone-platform', () => {
    expect(isWayland('x11', { WAYLAND_DISPLAY: 'wayland-0' })).toBe(false);
    expect(isWayland('wayland', {})).toBe(true);
  });

  it('detects the session otherwise', () => {
    expect(isWayland('', { WAYLAND_DISPLAY: 'wayland-0' })).toBe(true);
    expect(isWayland('auto', { XDG_SESSION_TYPE: 'wayland' })).toBe(true);
    expect(isWayland('', { XDG_SESSION_TYPE: 'x11', DISPLAY: ':0' })).toBe(false);
  });
});

describe('restoreBounds', () => {
  it('uses the config size without saved state', () => {
    expect(restoreBounds(undefined, limits, [fullHd], true)).toEqual({
      width: 1280,
      height: 800,
      maximized: false,
    });
  });

  it('restores the saved size but not the position on Wayland', () => {
    const saved = { width: 1500, height: 900, x: 100, y: 50, maximized: true };
    expect(restoreBounds(saved, limits, [fullHd], false)).toEqual({
      width: 1500,
      height: 900,
      maximized: true,
    });
  });

  it('restores the position on X11 when it is on screen', () => {
    const saved = { width: 1500, height: 900, x: 2000, y: 100, maximized: false };
    expect(restoreBounds(saved, limits, [fullHd, right], true)).toMatchObject({ x: 2000, y: 100 });
  });

  it('drops a position on an unplugged monitor', () => {
    const saved = { width: 1500, height: 900, x: 2000, y: 100, maximized: false };
    const bounds = restoreBounds(saved, limits, [fullHd], true);
    expect(bounds.x).toBeUndefined();
    expect(bounds.y).toBeUndefined();
  });

  it('drops a position that leaves almost nothing visible', () => {
    const saved = { width: 1000, height: 700, x: 1880, y: 0, maximized: false };
    expect(restoreBounds(saved, limits, [fullHd], true).x).toBeUndefined();
  });

  it('clamps to the largest work area and to the minimum size', () => {
    const huge = { width: 5000, height: 3000, maximized: false };
    expect(restoreBounds(huge, limits, [fullHd, right], false)).toMatchObject({
      width: 2560,
      height: 1400,
    });
    const tiny = { width: 300, height: 200, maximized: false };
    expect(restoreBounds(tiny, limits, [fullHd], false)).toMatchObject({
      width: 800,
      height: 600,
    });
  });

  it('does not clamp to zero without displays', () => {
    expect(restoreBounds(undefined, limits, [], false)).toMatchObject({ width: 1280, height: 800 });
  });
});

describe('captureState', () => {
  const normal = { x: 5, y: 6, width: 1000, height: 700 };

  it('keeps the position on X11 only', () => {
    expect(captureState(normal, false, true)).toEqual({ ...normal, maximized: false });
    expect(captureState(normal, true, false)).toEqual({
      width: 1000,
      height: 700,
      maximized: true,
    });
  });
});
