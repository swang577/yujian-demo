import { createApplication } from '../../create-application';
import { loadEnv } from '../config/env';
import { ApiException } from '../kernel/http/api.exception';
import { AdminAuthService } from './admin-auth.service';

export function readBootstrapPhone(argv: readonly string[]): string {
  const index = argv.indexOf('--phone');
  const phone = index >= 0 ? argv[index + 1]?.trim() ?? '' : '';
  if (!phone || phone.startsWith('-')) return '';
  return phone;
}

async function main(): Promise<void> {
  const phone = readBootstrapPhone(process.argv);
  if (!phone) {
    process.stderr.write('usage: npm run admin:bootstrap -- --phone <e164>\n');
    process.exitCode = 1;
    return;
  }
  const app = await createApplication(loadEnv());
  try {
    const created = await app.get(AdminAuthService).bootstrap(phone);
    process.stdout.write(`super_admin ${created.adminId}\n`);
  } catch (error) {
    const code = error instanceof ApiException ? error.code : 'BOOTSTRAP_FAILED';
    process.stderr.write(`${code}\n`);
    process.exitCode = 1;
  } finally {
    await app.close();
  }
}

if (process.argv[1]?.includes('bootstrap-cli')) {
  void main();
}
