import { describe, expect, it } from 'vitest';
import {
  findProtocolArg,
  parseMailto,
  resolveProtocolUrl,
  templateProblem,
  type Protocol,
} from '../src/protocols';

const msteams: Protocol = { scheme: 'msteams', template: 'https://teams.microsoft.com{path}' };
const mailto: Protocol = {
  scheme: 'mailto',
  template:
    'https://outlook.office.com/mail/deeplink/compose?to={to}&cc={cc}&bcc={bcc}&subject={subject}&body={body}',
  open: 'window',
};
const teamsDomains = ['teams.microsoft.com', 'login.microsoftonline.com'];
const outlookDomains = ['outlook.office.com'];

describe('findProtocolArg', () => {
  const protocols = [msteams, mailto];

  it('finds the link among launcher arguments', () => {
    const argv = ['/opt/pwa4linux/pwa4linux', '--app=teams', 'msteams:/l/chat/0/0'];
    expect(findProtocolArg(argv, protocols)).toEqual({
      protocol: msteams,
      link: 'msteams:/l/chat/0/0',
    });
  });

  it('compares schemes case-insensitively', () => {
    expect(findProtocolArg(['MAILTO:a@b.c'], protocols)?.protocol).toBe(mailto);
  });

  it('skips options, paths and unconfigured schemes', () => {
    expect(
      findProtocolArg(['--app=msteams:x', '/home/me/repo', '.', 'tel:123', 'https://x'], protocols),
    ).toBeUndefined();
  });
});

describe('parseMailto', () => {
  it('reads RFC 6068 fields', () => {
    expect(
      parseMailto('mailto:a@b.c,d@e.f?CC=x@y.z&subject=Hello%20there&body=Line%0Atwo&bcc=q@r.s'),
    ).toEqual({
      to: 'a@b.c,d@e.f',
      cc: 'x@y.z',
      bcc: 'q@r.s',
      subject: 'Hello there',
      body: 'Line\ntwo',
    });
  });

  it('merges to= headers with the address part and keeps + literal', () => {
    expect(parseMailto('mailto:a+tag@b.c?to=d@e.f&subject=1+1').to).toBe('a+tag@b.c,d@e.f');
    expect(parseMailto('mailto:?subject=1+1').subject).toBe('1+1');
  });

  it('survives broken percent escapes', () => {
    expect(parseMailto('mailto:a@b.c?subject=100%').subject).toBe('100%');
  });
});

describe('resolveProtocolUrl', () => {
  it('maps msteams: paths onto the template', () => {
    expect(
      resolveProtocolUrl(
        'msteams:/l/meetup-join/19%3ameeting_x%40thread.v2/0?context=%7b%7d',
        msteams,
        teamsDomains,
      ),
    ).toBe('https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0?context=%7b%7d');
  });

  it('drops the authority of msteams://host/… links', () => {
    expect(
      resolveProtocolUrl('msteams://teams.microsoft.com/l/chat/0/0', msteams, teamsDomains),
    ).toBe('https://teams.microsoft.com/l/chat/0/0');
    expect(resolveProtocolUrl('msteams://evil.example/l/x', msteams, teamsDomains)).toBe(
      'https://teams.microsoft.com/l/x',
    );
  });

  it('adds the leading slash', () => {
    expect(resolveProtocolUrl('msteams:l/chat', msteams, teamsDomains)).toBe(
      'https://teams.microsoft.com/l/chat',
    );
  });

  it.each(['msteams:@evil.example/', 'msteams:\\\\evil.example/', 'msteams:/..//evil.example'])(
    'keeps %s on the app host',
    (link) => {
      const url = resolveProtocolUrl(link, msteams, teamsDomains);
      expect(url === undefined || new URL(url).hostname === 'teams.microsoft.com').toBe(true);
    },
  );

  it('fills mailto fields, encoded', () => {
    const url = resolveProtocolUrl('mailto:a@b.c?subject=Hi%20%26%20bye', mailto, outlookDomains)!;
    const q = new URL(url).searchParams;
    expect(q.get('to')).toBe('a@b.c');
    expect(q.get('subject')).toBe('Hi & bye');
    expect(q.get('cc')).toBe('');
  });

  it('cannot inject query parameters through a field', () => {
    const url = resolveProtocolUrl('mailto:a@b.c%26cc%3Devil@x.y', mailto, outlookDomains)!;
    const q = new URL(url).searchParams;
    expect(q.get('to')).toBe('a@b.c&cc=evil@x.y');
    expect(q.get('cc')).toBe('');
  });

  it('refuses results outside the app domains', () => {
    const foreign: Protocol = { scheme: 'x', template: 'https://elsewhere.example{path}' };
    expect(resolveProtocolUrl('x:/a', foreign, teamsDomains)).toBeUndefined();
  });

  it.each(['msteams:/a b', 'msteams:/a\nb', 'msteams:/a\u0000', `msteams:/${'a'.repeat(9000)}`])(
    'refuses malformed link %#',
    (link) => {
      expect(resolveProtocolUrl(link, msteams, teamsDomains)).toBeUndefined();
    },
  );

  it('passes the whole link with {url}', () => {
    const p: Protocol = { scheme: 'web+x', template: 'https://teams.microsoft.com/open?u={url}' };
    expect(resolveProtocolUrl('web+x:a/b?c=d', p, teamsDomains)).toBe(
      'https://teams.microsoft.com/open?u=web%2Bx%3Aa%2Fb%3Fc%3Dd',
    );
  });
});

describe('templateProblem', () => {
  it.each([msteams.template, mailto.template, 'https://x.example/a?u={url}', 'http://x.example/'])(
    'accepts %s',
    (t) => {
      expect(templateProblem(t)).toBeUndefined();
    },
  );

  it.each([
    ['https://x.example/{nope}', /unknown placeholder \{nope\}/],
    ['ftp://x.example/{path}', /http\(s\)/],
    ['{url}', /http\(s\)/],
    ['https://{to}.example/', /host/],
    ['https://x{subject}.example/', /host/],
    ['https://x.example{to}/', /host/],
    ['https://{path}', /with a host/],
    ['https://{path}x.example/', /with a host/],
  ])('rejects %s', (t, message) => {
    expect(templateProblem(t)).toMatch(message);
  });
});
