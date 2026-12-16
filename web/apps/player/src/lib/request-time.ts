import { cache } from 'react';

/** Share one timestamp across all server components rendered for this request. */
export const requestTime = cache(() => Date.now());
