import type Redis from 'ioredis';

const RELEASE_LOCK = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

export function slotLockKey(tenantId: string, slotId: string): string {
  return `sched:hold:${tenantId}:${slotId}`;
}

export async function acquireSlotLocks(
  redis: Redis,
  tenantId: string,
  slotIds: readonly string[],
  orderId: string,
  ttlMs: number,
): Promise<boolean> {
  const acquired: string[] = [];
  const ttl = Math.max(1, Math.floor(ttlMs));
  try {
    for (const slotId of [...slotIds].sort()) {
      const result = await redis.set(slotLockKey(tenantId, slotId), orderId, 'PX', ttl, 'NX');
      if (result !== 'OK') {
        await releaseSlotLocks(redis, tenantId, acquired, orderId);
        return false;
      }
      acquired.push(slotId);
    }
    return true;
  } catch (error) {
    await releaseSlotLocks(redis, tenantId, acquired, orderId);
    throw error;
  }
}

export async function releaseSlotLocks(
  redis: Redis,
  tenantId: string,
  slotIds: readonly string[],
  orderId: string,
): Promise<void> {
  for (const slotId of slotIds) {
    await redis.eval(RELEASE_LOCK, 1, slotLockKey(tenantId, slotId), orderId);
  }
}
