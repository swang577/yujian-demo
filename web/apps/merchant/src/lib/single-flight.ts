type Entry<T> = { promise: Promise<T>; expiresAt: number };

/**
 * Share one in-flight (and just-finished) call between concurrent callers with the same key.
 * Refresh tokens rotate on use and reuse revokes the whole family, so parallel requests carrying
 * one token must end up as one backend call. Per process.
 */
export function createSingleFlight<T>(opts: { ttlMs?: number; keep?: (value: T) => boolean; now?: () => number } = {}) {
  const { ttlMs = 30_000, keep = () => true, now = () => Date.now() } = opts;
  const entries = new Map<string, Entry<T>>();

  return {
    run(key: string, task: () => Promise<T>): Promise<T> {
      const t = now();
      for (const [k, e] of entries) if (e.expiresAt <= t) entries.delete(k);
      const existing = entries.get(key);
      if (existing) return existing.promise;
      // never expires while in flight; the TTL starts when the answer arrives
      const entry: Entry<T> = { promise: task(), expiresAt: Number.POSITIVE_INFINITY };
      entries.set(key, entry);
      entry.promise.then(
        (value) => {
          if (keep(value)) entry.expiresAt = now() + ttlMs;
          else entries.delete(key);
        },
        () => entries.delete(key),
      );
      return entry.promise;
    },
    clear: () => entries.clear(),
  };
}
