import type { Session } from 'electron';
import {
  decidePermission,
  describePermission,
  type PermissionGate,
  type PermissionRules,
} from './policy/permissions';

/**
 * Logs each distinct decision once: Chromium repeats permission checks constantly (every
 * `Notification.permission` read is one), so logging them all would flood the output.
 * Denials are always logged, grants only with `debug`.
 */
function onceLogger(debug: boolean): (line: string, granted: boolean) => void {
  const seen = new Set<string>();
  return (line, granted) => {
    if ((granted && !debug) || seen.has(line)) return;
    seen.add(line);
    if (granted) console.log(`pwa4linux: permission ${line}`);
    else console.warn(`pwa4linux: permission ${line}`);
  };
}

/**
 * Installs the permission handlers on `ses` (§3.7). Without them Electron grants every
 * permission to every page, so this must run before the first window loads anything.
 * Returns the decision function so the screen-share handler applies the same rules.
 */
export function installPermissions(
  ses: Session,
  rules: PermissionRules,
  debug: boolean,
): PermissionGate {
  const log = onceLogger(debug);

  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    const granted = decidePermission(permission, details.requestingUrl, [wc.getURL()], rules);
    log(describePermission('request', permission, details.requestingUrl, granted), granted);
    callback(granted);
  });

  ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => {
    // wc is null for service workers; embeddingOrigin is set for cross-origin subframes.
    const context = [wc?.getURL(), details.embeddingOrigin];
    const granted = decidePermission(permission, requestingOrigin, context, rules);
    log(describePermission('check', permission, requestingOrigin, granted), granted);
    return granted;
  });

  return (permission, requesting, context) => {
    const granted = decidePermission(permission, requesting, context, rules);
    log(describePermission('display-media', permission, requesting, granted), granted);
    return granted;
  };
}
