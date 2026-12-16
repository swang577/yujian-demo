import { createApplication } from './create-application';
import { loadEnv } from './core/config/env';

async function bootstrap(): Promise<void> {
  const env = loadEnv();
  const app = await createApplication(env);
  await app.listen(env.PORT, '0.0.0.0');
}

bootstrap().catch((error: unknown) => {
  const message = error instanceof Error ? (error.stack ?? error.message) : 'Failed to start';
  process.stderr.write(`${message}\n`);
  process.exit(1);
});
