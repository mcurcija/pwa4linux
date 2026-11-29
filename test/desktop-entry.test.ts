import { describe, expect, it } from 'vitest';
import { desktopId, quoteExecArg, renderDesktopEntry } from '../src/desktop-entry';

describe('quoteExecArg', () => {
  it('leaves plain arguments alone', () => {
    expect(quoteExecArg('/opt/pwa4linux/electron')).toBe('/opt/pwa4linux/electron');
    expect(quoteExecArg('--app=teams')).toBe('--app=teams');
  });

  it('quotes reserved characters and escapes inside quotes', () => {
    expect(quoteExecArg('/home/me/my apps')).toBe('"/home/me/my apps"');
    expect(quoteExecArg('a"b$c`d\\e')).toBe('"a\\"b\\$c\\`d\\\\e"');
  });

  it('doubles percent signs so they are not field codes', () => {
    expect(quoteExecArg('100%u')).toBe('100%%u');
  });

  it.each(['', 'a\nb'])('rejects %j', (arg) => {
    expect(() => quoteExecArg(arg)).toThrow();
  });
});

describe('renderDesktopEntry', () => {
  it('renders identity keys and appends %u', () => {
    const text = renderDesktopEntry({
      appId: 'teams',
      name: 'Microsoft Teams',
      exec: [
        '/home/me/pwa 4linux/node_modules/.bin/electron',
        '/home/me/pwa 4linux',
        '--app=teams',
      ],
      icon: 'internet-web-browser',
    });
    expect(text).toContain(
      'Exec="/home/me/pwa 4linux/node_modules/.bin/electron" "/home/me/pwa 4linux" --app=teams %u\n',
    );
    expect(text).toContain('StartupWMClass=pwa4linux-teams\n');
    expect(text).toContain('Name=Microsoft Teams\n');
    expect(text.startsWith('[Desktop Entry]\n')).toBe(true);
  });

  it('applies string escaping on top of Exec quoting', () => {
    const text = renderDesktopEntry({ appId: 'x', name: 'A\nB', exec: ['a\\b'], icon: 'i' });
    expect(text).toContain('Name=A\\nB\n');
    // quoteExecArg gives "a\\b"; the string-value escape doubles each backslash again.
    expect(text).toContain('Exec="a\\\\\\\\b" %u\n');
  });

  it('omits %u when urlArg is false', () => {
    const text = renderDesktopEntry({
      appId: 'x',
      name: 'X',
      exec: ['x'],
      icon: 'i',
      urlArg: false,
    });
    expect(text).toContain('Exec=x\n');
  });

  it('derives the desktop id from the app id', () => {
    expect(desktopId('outlook')).toBe('pwa4linux-outlook');
  });
});

describe('renderDesktopEntry schemes', () => {
  it('declares schemes as MimeType', () => {
    const text = renderDesktopEntry({
      appId: 'outlook',
      name: 'Outlook',
      exec: ['x'],
      icon: 'i',
      schemes: ['mailto', 'web+x'],
    });
    expect(text).toContain('MimeType=x-scheme-handler/mailto;x-scheme-handler/web+x;\n');
  });

  it('has no MimeType without schemes', () => {
    expect(renderDesktopEntry({ appId: 'x', name: 'X', exec: ['x'], icon: 'i' })).not.toContain(
      'MimeType',
    );
  });

  it('rejects scheme injection', () => {
    expect(() =>
      renderDesktopEntry({
        appId: 'x',
        name: 'X',
        exec: ['x'],
        icon: 'i',
        schemes: ['a;\nExec=evil'],
      }),
    ).toThrow();
  });
});
