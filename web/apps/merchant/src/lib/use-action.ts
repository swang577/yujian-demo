'use client';

import { useCallback, useRef, useState } from 'react';
import { KeyHolder } from './idempotency';

/** One write at a time: busy flag, mapped error, and an idempotency key that stays stable across retries. */
export function useAction() {
  const keys = useRef(new KeyHolder());
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const run = useCallback(async <T,>(signature: string, fn: (key: string) => Promise<T>): Promise<{ value: T } | null> => {
    if (running.current) return null;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      const value = await fn(keys.current.keyFor(signature));
      keys.current.reset();
      return { value };
    } catch (e) {
      setError(e);
      return null;
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);

  const clear = useCallback(() => setError(null), []);
  return { busy, error, run, clear };
}
