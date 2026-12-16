'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/** After a RATE_LIMITED answer the submit button stays disabled for a while. */
export function useCooldown(ms = 30_000) {
  const [locked, setLocked] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const trigger = useCallback(() => {
    setLocked(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setLocked(false), ms);
  }, [ms]);
  return { locked, trigger };
}
