import { describe, expect, it } from 'vitest';
import { launcherEntryArgs } from '../src/badge/launcher';

describe('launcherEntryArgs', () => {
  it('emits the LauncherEntry Update signal for the desktop file', () => {
    expect(launcherEntryArgs('pwa4linux-teams.desktop', 3)).toEqual([
      'emit',
      '--session',
      '--object-path',
      '/com/canonical/unity/launcherentry/1',
      '--signal',
      'com.canonical.Unity.LauncherEntry.Update',
      "'application://pwa4linux-teams.desktop'",
      "{'count': <int64 3>, 'count-visible': <true>}",
    ]);
  });

  it('hides the count at 0 and never sends a negative or fractional count', () => {
    expect(launcherEntryArgs('a.desktop', 0).at(-1)).toBe(
      "{'count': <int64 0>, 'count-visible': <false>}",
    );
    expect(launcherEntryArgs('a.desktop', -2).at(-1)).toContain('<int64 0>');
    expect(launcherEntryArgs('a.desktop', 2.7).at(-1)).toContain('<int64 2>');
  });

  it('cannot break out of the GVariant string', () => {
    expect(launcherEntryArgs("x'y\\.desktop", 1)[6]).toBe("'application://xy.desktop'");
  });
});
