import { serverBaseUrl } from '@aiyundong/api-client/server';
import { loadCapabilities, type CapabilitiesLoad } from '@aiyundong/module-sdk';
import { cache } from 'react';

export const getCapabilities = cache(async (): Promise<CapabilitiesLoad> => loadCapabilities(serverBaseUrl()));
