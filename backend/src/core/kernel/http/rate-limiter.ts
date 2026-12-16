import { Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS } from '../../config/tokens';
import { ApiException } from './api.exception';

@Injectable()
export class RateLimiter {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async hit(key: string, limit: number, windowMs: number, code = 'TOO_MANY_REQUESTS'): Promise<void> {
    const redisKey = `limit:${key}`;
    const hits = await this.redis.incr(redisKey);
    if (hits === 1) await this.redis.pexpire(redisKey, windowMs);
    const ttl = await this.redis.pttl(redisKey);
    if (ttl < 0) await this.redis.pexpire(redisKey, windowMs);
    if (hits > limit) throw new ApiException(429, code);
  }
}
