// Writes build/linux/share for the deb/rpm packages: `npm run system-files` (run by
// `npm run dist`). packaging/electron-builder.config.js maps that directory to /usr/share.

import path from 'node:path';
import { writeSystemFiles } from './system-files';

const root = path.resolve(__dirname, '..');
const shareDir = path.join(root, 'build', 'linux', 'share');
const { apps, files } = writeSystemFiles(shareDir, path.join(root, 'apps'));
console.log(`Wrote ${files.length} files for ${apps.join(', ')} to ${shareDir}`);
