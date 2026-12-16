/** Path the player site serves the local mock cashier under, so another device can finish a test payment. */
export const RELAY_PATH = '/api/mock-cashier';

export function relayEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.APP_ENV === 'local' && env.MOCK_CASHIER_RELAY === '1';
}

/** Only the checkout page and its two buttons are ever forwarded. */
export function relayTarget(method: 'GET' | 'POST', path: string[]): string | null {
  const [pay, checkout, id, action, ...rest] = path;
  if (pay !== 'pay' || checkout !== 'checkout' || !id || !/^[A-Za-z0-9_-]{1,80}$/.test(id) || rest.length) return null;
  const allowed = method === 'GET' ? action === undefined : action === 'pay' || action === 'cancel';
  return allowed ? `/pay/checkout/${id}${action ? `/${action}` : ''}` : null;
}
