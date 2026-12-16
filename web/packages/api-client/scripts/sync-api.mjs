import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ref = process.argv[2] || 'sandbox';
const raw = execFileSync(
  'gh',
  [
    'api',
    `repos/aiyundong/backend/contents/contracts/openapi.json?ref=${ref}`,
    '-H',
    'Accept: application/vnd.github.raw',
  ],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
);

let document;
try {
  document = JSON.parse(raw);
} catch {
  console.error('openapi spec is not JSON');
  process.exit(1);
}

if (!document?.paths?.['/v1/auth/sms/verify']) {
  console.error('openapi spec is missing /v1/auth/sms/verify');
  process.exit(1);
}

const target = join(dirname(fileURLToPath(import.meta.url)), '..', 'openapi.json');
writeFileSync(target, raw.endsWith('\n') ? raw : `${raw}\n`);
