// electron-builder config: `npm run dist` builds the AppImage, deb and rpm into release/.
// Loaded by electron-builder through jiti, so it may import from src/.

import path from 'node:path';
import type { Configuration } from 'electron-builder';
import { SYSTEM_EXEC_PATH } from '../src/system-files';

const root = path.resolve(__dirname, '..');

const productName = 'pwa4linux';
// The deb/rpm launchers in build/linux/share run this path (system-files.ts).
if (SYSTEM_EXEC_PATH !== `/opt/${productName}/${productName}`) {
  throw new Error(`SYSTEM_EXEC_PATH ${SYSTEM_EXEC_PATH} does not match the install location`);
}

// Launchers and icons for the bundled apps (`npm run system-files`), owned by the package.
const systemFiles = [`${path.join(root, 'build', 'linux', 'share')}/=/usr/share/`];

const config: Configuration = {
  appId: 'io.github.mcurcija.pwa4linux',
  productName,
  copyright: 'Copyright © 2026 Mario Curcija',
  directories: { output: 'release', buildResources: 'packaging' },
  files: [
    'package.json',
    'dist/**/*',
    '!dist/**/*.map',
    '!dist/gen-system-files.js',
    '!dist/system-files.js',
    '!dist/config/gen-schema.js',
    'apps/**/*',
  ],
  // No asar: icon and config paths are handed to programs outside Electron (tray host,
  // launchers), which can't read inside an archive.
  asar: false,
  publish: null,
  linux: {
    target: ['AppImage', 'deb', 'rpm'],
    executableName: productName,
    icon: 'apps/icons/default.png',
    category: 'Network',
    synopsis: 'Web apps such as Teams and Outlook as separate Linux desktop apps',
    maintainer: 'Mario Curcija <mcurcija@users.noreply.github.com>',
    // The runtime's own entry: `pwa4linux` without --app only prints an error, so keep it
    // out of menus. The apps have their own launchers.
    // StartupWMClass must not be `pwa4linux` (electron-builder's default): every app
    // window has that resource name, and Plasma's task manager falls back to matching
    // StartupWMClass against it, so all apps grouped under this entry with the default icon.
    desktop: { entry: { NoDisplay: 'true', StartupWMClass: `${productName}-runtime` } },
  },
  deb: { fpm: systemFiles },
  rpm: { fpm: systemFiles },
  appImage: {
    // Without the version, so a launcher made by `install --all` can survive an update
    // by replacing the file.
    artifactName: '${productName}-${arch}.AppImage',
  },
};

export default config;
