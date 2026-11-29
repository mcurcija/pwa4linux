import { describe, expect, it } from 'vitest';
import { applyDomainOverride, type DomainLists } from '../src/config/override';

const base = {
  id: 'teams',
  internalDomains: ['teams.microsoft.com'],
  authDomains: ['login.microsoftonline.com'],
};

describe('applyDomainOverride', () => {
  it('appends user auth domains to the bundled ones', () => {
    const merged = applyDomainOverride(base, { authDomains: ['oidc.silverfort.com'] }, 'u.json');
    expect(merged.authDomains).toEqual(['login.microsoftonline.com', 'oidc.silverfort.com']);
    expect(merged.internalDomains).toEqual(['teams.microsoft.com']);
  });

  it('deduplicates and lowercases', () => {
    const merged = applyDomainOverride(
      base,
      { authDomains: ['Login.MicrosoftOnline.com', 'login.microsoftonline.com'] },
      'u.json',
    );
    expect(merged.authDomains).toEqual(['login.microsoftonline.com']);
  });

  it('does not mutate the base config', () => {
    applyDomainOverride(base, { internalDomains: ['x.example'] }, 'u.json');
    expect(base.internalDomains).toEqual(['teams.microsoft.com']);
  });

  it('works when the base has no domain lists', () => {
    const bare: DomainLists & { id: string } = { id: 'blah' };
    expect(applyDomainOverride(bare, { authDomains: ['idp.example'] }, 'u.json')).toEqual({
      id: 'blah',
      authDomains: ['idp.example'],
    });
  });

  it.each([[[]], ['x'], [null], [{ authDomains: 'oidc.silverfort.com' }], [{ authDomains: [1] }]])(
    'rejects %j with the file name',
    (override) => {
      expect(() => applyDomainOverride(base, override, 'u.json')).toThrow(/u\.json/);
    },
  );
});
