import type { SecretsProvider } from '../../ports/secrets-provider';

export class EnvSecretsProvider implements SecretsProvider {
  async get(name: string): Promise<string | undefined> {
    const value = process.env[name];
    if (value === undefined || value.length === 0) return undefined;
    return value;
  }
}
