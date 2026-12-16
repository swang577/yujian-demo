import type { ThrottlerStorage } from '@nestjs/throttler';
import type { ThrottlerStorageRecord } from '@nestjs/throttler/dist/throttler-storage-record.interface';
import type Redis from 'ioredis';

export class RedisThrottlerStorage implements ThrottlerStorage {
  constructor(private readonly redis: Redis) {}

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    const hitKey = `throttle:${throttlerName}:${key}`;
    const blockKey = `throttle:block:${throttlerName}:${key}`;
    const blockedMs = await this.redis.pttl(blockKey);
    if (blockedMs > 0) {
      const hits = Number((await this.redis.get(hitKey)) ?? '0');
      const hitTtl = await this.redis.pttl(hitKey);
      return {
        totalHits: hits,
        timeToExpire: Math.max(0, Math.ceil(hitTtl / 1000)),
        isBlocked: true,
        timeToBlockExpire: Math.ceil(blockedMs / 1000),
      };
    }
    const hits = await this.redis.incr(hitKey);
    if (hits === 1) await this.redis.pexpire(hitKey, ttl);
    let hitTtl = await this.redis.pttl(hitKey);
    if (hitTtl < 0) {
      await this.redis.pexpire(hitKey, ttl);
      hitTtl = ttl;
    }
    let isBlocked = false;
    let timeToBlockExpire = 0;
    if (hits > limit) {
      isBlocked = true;
      const blockMs = blockDuration > 0 ? blockDuration : ttl;
      await this.redis.set(blockKey, '1', 'PX', blockMs);
      timeToBlockExpire = Math.ceil(blockMs / 1000);
    }
    return {
      totalHits: hits,
      timeToExpire: Math.max(0, Math.ceil(hitTtl / 1000)),
      isBlocked,
      timeToBlockExpire,
    };
  }
}
