export interface SecretsProvider {
  get(name: string): Promise<string | undefined>;
}
