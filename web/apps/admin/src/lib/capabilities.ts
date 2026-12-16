import { backendUrl } from './admin-api';
import { loadCapabilities, type CapabilitiesLoad } from '@aiyundong/module-sdk';
import { cache } from 'react';

export const getCapabilities = cache(async (): Promise<CapabilitiesLoad> => loadCapabilities(backendUrl()));
