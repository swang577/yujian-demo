import { bff } from '@/lib/bff-client';
import type { GridDto, LocationDto, PricingBody } from './types';

export const courtBookingApi = {
  grid: (locationId: string, date: string) => bff<GridDto>('GET', `court-booking/venues/${locationId}/grid?date=${date}`),
  savePricing: (locationId: string, body: PricingBody, key: string) =>
    bff<PricingBody & { locationId: string }>('PUT', `court-booking/locations/${locationId}/pricing`, { body, idempotencyKey: key }),
  addLocation: (
    tenantId: string,
    body: { name: string; addressLine: string; provinceCode?: string; cityCode?: string; districtCode?: string; postalCode?: string; isPrimary: boolean },
    key: string,
  ) => bff<LocationDto>('POST', `tenants/${tenantId}/locations`, { body, idempotencyKey: key }),
};
