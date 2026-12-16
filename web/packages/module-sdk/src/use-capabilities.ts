'use client';

import { useEffect, useState } from 'react';
import { EMPTY_CAPABILITIES, fetchCapabilities } from './capabilities';
import type { Capabilities } from './types';

export type CapabilityState = {
  status: 'loading' | 'ready' | 'error';
  capabilities: Capabilities;
  error: string | null;
};

export function useCapabilities(baseUrl: string): CapabilityState {
  const [state, setState] = useState<CapabilityState>({
    status: 'loading',
    capabilities: EMPTY_CAPABILITIES,
    error: null,
  });

  useEffect(() => {
    const controller = new AbortController();
    fetchCapabilities(baseUrl, controller.signal)
      .then((capabilities) => {
        if (controller.signal.aborted) {
          return;
        }
        setState({ status: 'ready', capabilities, error: null });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        setState({
          status: 'error',
          capabilities: EMPTY_CAPABILITIES,
          error: error instanceof Error ? error.message : 'capabilities failed',
        });
      });
    return () => controller.abort();
  }, [baseUrl]);

  return state;
}
