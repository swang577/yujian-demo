'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/** Client read with loading and error states. `key` changes reload; `data` is kept while reloading. */
export function useLoad<T>(key: string | null, fn: () => Promise<T>) {
  const fnRef = useRef(fn);
  useEffect(() => { fnRef.current = fn; });
  const [round, setRound] = useState(0);
  const [result, setResult] = useState<{ key: string; round: number; data: T | null; error: unknown } | null>(null);
  const current = result?.key === key ? result : null;

  useEffect(() => {
    if (key === null) return;
    let live = true;
    fnRef.current().then(
      (data) => { if (live) setResult({ key, round, data, error: null }); },
      (error) => {
        if (live) setResult((prev) => ({ key, round, data: prev?.key === key ? prev.data : null, error }));
      },
    );
    return () => { live = false; };
  }, [key, round]);

  const setData = useCallback((data: T) => {
    setResult((prev) => prev && prev.key === key ? { ...prev, data } : prev);
  }, [key]);
  const reload = useCallback(() => setRound((n) => n + 1), []);
  const loading = key !== null && current?.round !== round;
  return { data: current?.data ?? null, error: loading ? null : current?.error ?? null, loading, reload, setData };
}
