export function contentSecurityPolicy(options: { nonce: string; dev: boolean }): string;

export function securityHeaders(options: {
  nonce: string;
  dev: boolean;
  hsts: boolean;
}): Array<{ key: string; value: string }>;
