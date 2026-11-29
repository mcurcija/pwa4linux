// Pure user-agent helpers (§3.8): no electron imports.

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Removes the `Electron/x` and `<appName>/x` tokens so web apps see a plain Chrome UA.
 * Teams and Outlook may degrade or block unknown user agents.
 */
export function stripUaTokens(ua: string, appName: string): string {
  return ua
    .replace(/\sElectron\/\S+/g, '')
    .replace(new RegExp(`\\s${escapeRegExp(appName)}/\\S+`, 'g'), '');
}
