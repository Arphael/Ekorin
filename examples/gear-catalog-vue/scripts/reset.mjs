// npm run reset: deletes server/.data/ so the API starts again from seed/seed.json.
import { rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

rmSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'server', '.data'), { recursive: true, force: true });
console.log('State reset to seed.');
