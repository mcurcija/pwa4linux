import { describe, expect, it } from 'vitest';
import { parseGdbusBoolean } from '../src/tray-host';

describe('parseGdbusBoolean', () => {
  it('parses gdbus property output', () => {
    expect(parseGdbusBoolean('(<true>,)\n')).toBe(true);
    expect(parseGdbusBoolean('(<false>,)')).toBe(false);
  });

  it.each(['', '(true,)', '(<"true">,)', 'Error: GDBus.Error:…ServiceUnknown'])(
    'returns undefined for %j',
    (out) => {
      expect(parseGdbusBoolean(out)).toBeUndefined();
    },
  );
});
