'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '@/lib/client-api';
import type { ApiError } from '@/lib/errors';
import { isBookingQuote, type BookingQuote } from './terms';

type State = { key: string; quote: BookingQuote | null; error: ApiError | null };

/** The server's price and terms for the current selection; `body === null` means nothing to quote. */
export function useQuote(path: string, body: Record<string, unknown> | null) {
  const key = body ? JSON.stringify(body) : '';
  const [state, setState] = useState<State>({ key: '', quote: null, error: null });
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!key) return;
    let live = true;
    void apiRequest('POST', path, JSON.parse(key), { guard: isBookingQuote }).then((res) => {
      if (live) setState({ key, quote: res.ok ? res.data : null, error: res.ok ? null : res.error });
    });
    return () => {
      live = false;
    };
  }, [path, key, round]);
  const reload = useCallback(() => {
    setState({ key: '', quote: null, error: null });
    setRound((n) => n + 1);
  }, []);
  const current = state.key === key && key !== '';
  return { quote: current ? state.quote : null, error: current ? state.error : null, reload };
}
