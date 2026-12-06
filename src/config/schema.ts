// Pure app config schema (§5.3): no electron imports.
// apps/schema.json is generated from this file: `npm run schema`.

import { z } from 'zod';
import { RESERVED_SCHEMES, templateProblem } from '../protocols';

/** Same rule as parseCli: app ids become file paths. */
export const APP_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

// Lowercase host name with at least one dot. No scheme, port, path or wildcard. A bare
// label such as `com` would make a whole TLD internal (§3.1), so it is rejected.
const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const HOST = new RegExp(`^(?=.{1,253}$)${LABEL}(?:\\.${LABEL})+$`);

const domain = z
  .string()
  .toLowerCase()
  .regex(HOST, { error: 'expected a host name such as login.example.com (no scheme or path)' });

const domainList = z.array(domain).transform((list) => [...new Set(list)]);

/** Electron permission names (Session.setPermissionRequestHandler) that a config may grant. */
export const PERMISSIONS = [
  'ar',
  'automatic-fullscreen',
  'background-fetch',
  'background-sync',
  'captured-surface-control',
  'clipboard-read',
  'clipboard-sanitized-write',
  'display-capture',
  'fileSystem',
  'fullscreen',
  'geolocation',
  'hid',
  'idle-detection',
  'keyboardLock',
  'local-fonts',
  'media',
  'mediaKeySystem',
  'midi',
  'midiSysex',
  'notifications',
  'persistent-storage',
  'pointerLock',
  'screen-wake-lock',
  'serial',
  'speaker-selection',
  'storage-access',
  'top-level-storage-access',
  'usb',
  'window-management',
] as const;

/** Number of capture groups in a regex source, or an error message if it doesn't compile. */
function captureGroups(pattern: string): number | string {
  try {
    new RegExp(pattern);
  } catch (err) {
    // V8: "Invalid regular expression: /((/: Unterminated group" → keep the reason only.
    return `invalid regex: ${(err as Error).message.replace(/^.*: /, '')}`;
  }
  // An empty alternative makes every regex match '', so exec() always returns the groups.
  return new RegExp(`${pattern}|`).exec('')!.length - 1;
}

const userAgent = z.strictObject({
  /** Remove the `Electron/x` and `pwa4linux/x` tokens (§3.8). */
  stripTokens: z.boolean().default(true),
  /** Replace the whole UA string, e.g. with an Edge UA. Wins over stripTokens. */
  override: z.string().min(1).nullable().default(null),
});

const windowSize = z
  .strictObject({
    width: z.int().min(200).default(1280),
    height: z.int().min(200).default(800),
    minWidth: z.int().min(200).default(800),
    minHeight: z.int().min(200).default(600),
    /** Restore the last size (and the position on X11 only, §3.4). */
    rememberSize: z.boolean().default(true),
  })
  .check((ctx) => {
    const w = ctx.value;
    if (w.width < w.minWidth) {
      ctx.issues.push({
        code: 'custom',
        input: w,
        path: ['width'],
        message: 'smaller than minWidth',
      });
    }
    if (w.height < w.minHeight) {
      ctx.issues.push({
        code: 'custom',
        input: w,
        path: ['height'],
        message: 'smaller than minHeight',
      });
    }
  });

const tray = z.strictObject({
  enabled: z.boolean().default(true),
  closeToTray: z.boolean().default(true),
  startInTray: z.boolean().default(false),
});

// One object rather than a discriminated union: a user override may switch `source`
// while a `pattern` from the bundled config is still merged in.
const badge = z
  .strictObject({
    /** Where the unread count comes from (§3.3). */
    source: z.enum(['none', 'title', 'appBadge', 'dom']).default('appBadge'),
    /** source "title": regex over the page title, capture group 1 is the count. */
    pattern: z.string().min(1).optional(),
    /** source "dom": CSS selector whose text is the count. */
    selector: z.string().min(1).optional(),
    /** Draw the count onto the tray icon as well. */
    trayOverlay: z.boolean().default(true),
    /**
     * Emit the LauncherEntry D-Bus signal via `gdbus` instead of app.setBadgeCount(), in
     * case Electron's own signal breaks (§3.3).
     */
    forceDbus: z.boolean().default(false),
  })
  .check((ctx) => {
    const b = ctx.value;
    const issue = (path: string, message: string): void => {
      ctx.issues.push({ code: 'custom', input: b, path: [path], message });
    };
    if (b.pattern !== undefined) {
      const groups = captureGroups(b.pattern);
      if (typeof groups === 'string') issue('pattern', groups);
      else if (groups < 1)
        issue('pattern', 'needs a capture group for the count, e.g. ^\\((\\d+)\\)');
    }
    if (b.source === 'title' && b.pattern === undefined)
      issue('pattern', 'required when source is "title"');
    if (b.source === 'dom' && b.selector === undefined)
      issue('selector', 'required when source is "dom"');
  });

const protocol = z.strictObject({
  scheme: z
    .string()
    .toLowerCase()
    .regex(/^[a-z][a-z0-9+.-]*$/, { error: 'expected a URL scheme such as msteams' })
    .refine((s) => !RESERVED_SCHEMES.has(s), { error: 'reserved for the browser' }),
  /**
   * http(s) URL for a link of this scheme, with placeholders {path}, {url} and, for mailto,
   * {to}, {cc}, {bcc}, {subject}, {body} (src/protocols.ts). It must stay on the app's
   * domains, or links are refused.
   */
  template: z
    .string()
    .min(1)
    .check((ctx) => {
      const problem = templateProblem(ctx.value);
      if (problem !== undefined)
        ctx.issues.push({ code: 'custom', input: ctx.value, message: problem });
    }),
  /** Open the link in the main window (default) or in a window of its own, e.g. compose. */
  open: z.enum(['main', 'window']).default('main'),
});

export const appConfigSchema = z.strictObject({
  /** Editor hint only, e.g. "./schema.json". */
  $schema: z.string().optional(),
  id: z.string().regex(APP_ID, { error: 'use lowercase letters, digits and dashes' }),
  name: z.string().min(1),
  startUrl: z.url({ protocol: /^https?$/, error: 'expected an http(s) URL' }),
  /** Icon file. A relative path is resolved against the config file that sets it. */
  icon: z.string().min(1).optional(),
  /** Hosts that stay in the app, subdomains included (§3.1). The startUrl host always does. */
  internalDomains: domainList.default([]),
  /** Sign-in hosts, e.g. the organisation's IdP. Treated like internalDomains (§3.1). */
  authDomains: domainList.default([]),
  userAgent: userAgent.prefault({}),
  /** Permissions granted to internal domains; everything else is denied (§3.7). */
  permissions: z
    .array(z.enum(PERMISSIONS))
    .transform((list) => [...new Set(list)])
    .default(['notifications']),
  window: windowSize.prefault({}),
  tray: tray.prefault({}),
  badge: badge.prefault({}),
  /** Link schemes this app handles; the launcher declares them as MimeType (§3.9). */
  protocols: z
    .array(protocol)
    .default([])
    .check((ctx) => {
      const seen = new Set<string>();
      ctx.value.forEach((p, i) => {
        if (seen.has(p.scheme)) {
          ctx.issues.push({
            code: 'custom',
            input: ctx.value,
            path: [i, 'scheme'],
            message: `duplicate scheme ${p.scheme}`,
          });
        }
        seen.add(p.scheme);
      });
    }),
  autostart: z.boolean().default(false),
  /**
   * Keep session cookies on the app's domains across restarts, like Chrome's "Continue where
   * you left off" (§3.8.1). Without it Microsoft sign-ins are lost on quit. It gets around
   * a tenant's "don't keep me signed in" choice on this client.
   */
  persistSessionCookies: z.boolean().default(false),
  /**
   * Download the icons from the site's web app manifest and use them for the launcher, the
   * tray and the window (issue #15). They are stored per user and checked again weekly; the
   * bundled `icon` is used until then and whenever there is no usable manifest.
   */
  siteIcon: z.boolean().default(false),
  /** A test app: `pwa4linux install --all` skips it, installing it by name still works. */
  demo: z.boolean().default(false),
});

/** A fully validated app config with all defaults applied. */
export type AppConfig = z.output<typeof appConfigSchema>;

/** Top-level keys whose arrays are appended across config layers instead of replaced. */
export const ADDITIVE_KEYS: ReadonlySet<string> = new Set(['internalDomains', 'authDomains']);

/** Keys that describe one specific app and so are not allowed in defaults.json. */
export const APP_SPECIFIC_KEYS: ReadonlySet<string> = new Set([
  'id',
  'name',
  'startUrl',
  'icon',
  'protocols',
  'demo',
]);

/** Text of apps/schema.json, the JSON Schema for editor completion in apps/*.json. */
export function renderJsonSchema(): string {
  const schema = z.toJSONSchema(appConfigSchema, { io: 'input', target: 'draft-2020-12' });
  return JSON.stringify(schema, null, 2) + '\n';
}
