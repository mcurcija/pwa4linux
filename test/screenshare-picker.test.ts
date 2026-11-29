import { describe, expect, it } from 'vitest';
import { captureFlow, chosenSource, PICKER_HTML, pickerItems } from '../src/screenshare/picker';

describe('captureFlow', () => {
  it('uses the portal choice on Wayland', () => {
    expect(captureFlow(true, 1)).toBe('portal');
    expect(captureFlow(true, 2)).toBe('portal');
  });

  it('always asks on X11, even with one screen', () => {
    expect(captureFlow(false, 1)).toBe('picker');
    expect(captureFlow(false, 7)).toBe('picker');
  });

  it('cancels when there is nothing to share', () => {
    expect(captureFlow(true, 0)).toBe('cancel');
    expect(captureFlow(false, 0)).toBe('cancel');
  });
});

describe('pickerItems', () => {
  const png = 'data:image/png;base64,AAAA';

  it('puts screens first and keeps the order otherwise', () => {
    const items = pickerItems([
      { id: 'window:2:0', name: 'Firefox', thumbnail: png },
      { id: 'screen:0:0', name: 'Entire screen', thumbnail: png },
      { id: 'window:3:0', name: 'Terminal', thumbnail: png },
      { id: 'screen:1:0', name: 'Screen 2', thumbnail: png },
    ]);
    expect(items.map((i) => [i.id, i.kind])).toEqual([
      ['screen:0:0', 'screen'],
      ['screen:1:0', 'screen'],
      ['window:2:0', 'window'],
      ['window:3:0', 'window'],
    ]);
  });

  it('normalises, trims and fills in names', () => {
    const [a, b, c] = pickerItems([
      { id: 'window:1:0', name: '  two\n lines\t', thumbnail: '' },
      { id: 'window:2:0', name: '   ', thumbnail: '' },
      { id: 'window:3:0', name: 'x'.repeat(500), thumbnail: '' },
    ]);
    expect(a!.name).toBe('two lines');
    expect(b!.name).toBe('Window 2');
    expect(c!.name).toHaveLength(120);
    expect(c!.name.endsWith('…')).toBe(true);
  });

  it('keeps names as text, not markup', () => {
    const [item] = pickerItems([{ id: 'window:1:0', name: '<img onerror=x>', thumbnail: '' }]);
    expect(item!.name).toBe('<img onerror=x>');
  });

  it('only passes image data URLs as thumbnails', () => {
    const [a, b] = pickerItems([
      { id: 'screen:0:0', name: 'a', thumbnail: png },
      { id: 'screen:1:0', name: 'b', thumbnail: 'https://evil.example/x.png' },
    ]);
    expect(a!.thumbnail).toBe(png);
    expect(b!.thumbnail).toBe('');
  });
});

describe('chosenSource', () => {
  const offered = [{ id: 'screen:0:0' }, { id: 'window:5:0' }];

  it('returns an offered source', () => {
    expect(chosenSource('window:5:0', offered)).toBe(offered[1]);
  });

  it.each([null, undefined, 'window:6:0', 42, { id: 'screen:0:0' }, ''])(
    'treats %j as cancel',
    (choice) => {
      expect(chosenSource(choice, offered)).toBeUndefined();
    },
  );
});

describe('PICKER_HTML', () => {
  it('allows no scripts', () => {
    expect(PICKER_HTML).toContain("default-src 'none'");
    expect(PICKER_HTML).not.toContain('<script');
  });

  it('has the elements the picker preload uses', () => {
    for (const id of ['title', 'screens', 'windows', 'share', 'cancel']) {
      expect(PICKER_HTML).toContain(`id="${id}"`);
    }
  });
});
