'use client';

import { useRef, useState } from 'react';
import { apiRequest } from '@/lib/client-api';
import type { ApiError } from '@/lib/errors';
import { createActionKey } from '@/lib/idempotency';

/**
 * One write at a time (W11): a retry of the same request keeps its Idempotency-Key, a changed request
 * or a finished one gets a new key.
 */
export function useWrite() {
  const key = useRef(createActionKey());
  const last = useRef('');
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function send<T = unknown>(path: string, body: unknown) {
    if (running.current) return null;
    running.current = true;
    setBusy(true);
    setError(null);
    const signature = `${path} ${JSON.stringify(body)}`;
    if (last.current !== signature) key.current.renew();
    last.current = signature;
    const result = await apiRequest<T>('POST', path, body, { idempotencyKey: key.current.get() });
    running.current = false;
    setBusy(false);
    if (result.ok) {
      key.current.renew();
      return result;
    }
    setError(result.error);
    return result;
  }

  return { busy, error, send, clear: () => setError(null) };
}
