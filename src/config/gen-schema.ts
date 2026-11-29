// Writes apps/schema.json from the zod schema: `npm run schema`.
// test/config-schema.test.ts fails when the committed file is out of date.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { renderJsonSchema } from './schema';

const file = path.resolve(__dirname, '..', '..', 'apps', 'schema.json');
writeFileSync(file, renderJsonSchema());
console.log(`Wrote ${file}`);
