export function userAgentFamily(userAgent: string | undefined): string {
  const value = userAgent ?? '';
  if (value.includes('iPhone')) return 'iPhone';
  if (value.includes('iPad')) return 'iPad';
  if (value.includes('Android')) return 'Android';
  if (value.includes('Windows')) return 'Windows';
  if (value.includes('Mac OS X') || value.includes('Macintosh')) return 'Mac';
  if (value.includes('Linux')) return 'Linux';
  return 'Unknown';
}
