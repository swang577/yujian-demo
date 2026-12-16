export function normalizePem(value: string, label: 'PRIVATE KEY' | 'PUBLIC KEY'): string {
  const unescaped = value.trim().replace(/\\n/g, '\n');
  if (unescaped.includes('-----BEGIN')) return unescaped;
  const body = unescaped.replace(/\s+/g, '');
  const lines = body.match(/.{1,64}/g)?.join('\n') ?? body;
  return `-----BEGIN ${label}-----\n${lines}\n-----END ${label}-----`;
}
