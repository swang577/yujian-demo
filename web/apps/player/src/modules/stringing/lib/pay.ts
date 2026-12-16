import { apiRequest } from '@/lib/client-api';
import { isOrder } from '@/modules/booking/lib/types';
import type { StringingOrder } from './types';

/**
 * The commerce order that pays a stringing job: the open one if there is one, else a new one.
 * The key is stable, so a retry cannot open a second order; replacing a closed order uses that
 * order's id as the key, so it is not answered with the closed one again.
 */
export async function payOrderFor(job: StringingOrder) {
  if (job.orderId) {
    const current = await apiRequest('GET', `orders/${job.orderId}`, undefined, { guard: isOrder });
    if (!current.ok || current.data.status === 'pending_payment') return current;
  }
  return apiRequest('POST', 'orders', { lines: [{ type: 'stringing', refId: job.id, quantity: 1 }] }, { idempotencyKey: job.orderId ?? job.id, guard: isOrder });
}
