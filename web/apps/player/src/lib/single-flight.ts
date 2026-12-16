type Entry<T> = { promise: Promise<T>; expiresAt: number };

/**
 * Share one in-flight (and just-finished) call between concurrent callers with the same key.
 * Refresh tokens rotate on use, so two parallel refreshes with one token would trip
 * REFRESH_REUSE_DETECTED; this keeps them to one backend call per token.
 */
export function createSingleFlight<T>(
  ttlMs = 10_000,
  now: () => number = () => Date.now(),
  /** A finished result this refuses is dropped, so the next caller tries again. */
  keep: (value: T) => boolean = () => true,
) {
  const entries = new Map<string, Entry<T>>();

  function sweep() {
    const t = now();
    for (const [key, entry] of entries) {
      if (entry.expiresAt <= t) entries.delete(key);
    }
  }

  return {
    run(key: string, task: () => Promise<T>): Promise<T> {
      sweep();
      const existing = entries.get(key);
      if (existing) return existing.promise;
      const promise = task();
      const entry = { promise, expiresAt: now() + ttlMs };
      entries.set(key, entry);
      void promise.then(
        (value) => {
          if (!keep(value) && entries.get(key) === entry) entries.delete(key);
        },
        () => {
          if (entries.get(key) === entry) entries.delete(key);
        },
      );
      return promise;
    },
    size: () => entries.size,
    clear: () => entries.clear(),
  };
}
