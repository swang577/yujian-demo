import { bff } from '@/lib/bff-client';
import type { AvailabilityBody, BlockResult, Resource, Schedule } from './types';

/** Typed calls for the scheduling module (browser side, through the BFF). */
export const schedulingApi = {
  listCourts: (locationId: string) => bff<{ resources: Resource[] }>('GET', `scheduling/resources?locationId=${locationId}&type=court`),
  createCourt: (body: { locationId: string; name: string; slotMinutes: number; displayIndex: number }, key: string) =>
    bff<Resource>('POST', 'scheduling/resources', { body: { ...body, type: 'court', sportId: 'badminton' }, idempotencyKey: key }),
  schedule: (resourceId: string, from: string, to: string) =>
    bff<Schedule>('GET', `scheduling/resources/${resourceId}/schedule?from=${from}&to=${to}`),
  saveAvailability: (resourceId: string, body: AvailabilityBody, key: string) =>
    bff<{ resourceId: string }>('PUT', `scheduling/resources/${resourceId}/availability-rules`, { body, idempotencyKey: key }),
  block: (resourceId: string, body: { startAt: string; endAt: string; reason: string }, key: string) =>
    bff<BlockResult>('POST', `scheduling/resources/${resourceId}/blocks`, { body, idempotencyKey: key }),
};
