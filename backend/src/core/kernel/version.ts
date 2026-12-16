import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

let cachedVersion: string | undefined;

export function packageVersion(): string {
  if (cachedVersion) return cachedVersion;
  let dir = __dirname;
  for (let depth = 0; depth < 6; depth += 1) {
    try {
      const parsed = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
        name?: string;
        version?: string;
      };
      if (parsed.name === '@aiyundong/backend' && parsed.version) {
        cachedVersion = parsed.version;
        return parsed.version;
      }
    } catch {
      dir = dirname(dir);
      continue;
    }
    dir = dirname(dir);
  }
  cachedVersion = '0.0.0';
  return cachedVersion;
}

export function commitSha(): string {
  return process.env.GIT_COMMIT && process.env.GIT_COMMIT.length > 0 ? process.env.GIT_COMMIT : 'dev';
}
