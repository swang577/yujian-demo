import { bff } from '@/lib/bff-client';

export type Status = 'awaiting_payment' | 'paid' | 'received' | 'stringing' | 'ready' | 'collected' | 'abandoned' | 'cancelling' | 'cancelled';
export type Job = {
  id: string;
  status: Status;
  racketDescription: string;
  stringName: string;
  tensionLbs: number;
  note: string | null;
  totalFen: number;
  refundedFen: number;
  refundPendingFen: number;
  payMethod: 'online' | 'member_card';
  redoCount: number;
  workStarted: boolean;
  dropOffOverdue: boolean;
  collectionOverdue: boolean;
  dueAt: string | null;
  createdAt: string;
};
export type StringOption = { id: string; brand: string; name: string; priceFen: number; tensionMinLbs: number; tensionMaxLbs: number; active: boolean };
export type Settings = { enabled: boolean; labourFeeFen: number; turnaroundHours: number; dropOffDays: number; collectDays: number; note: string | null };
export type PriceList = Settings & { suspended: boolean; strings: StringOption[] };
export type StringInput = Omit<StringOption, 'id' | 'active'> & { active?: boolean };
export type Step = 'receive' | 'start' | 'ready' | 'collect' | 'abandon' | 'cancel' | 'complaints';

export const stringingApi = {
  priceList: (locationId: string) => bff<PriceList>('GET', `stringing/merchant/locations/${locationId}`),
  saveSettings: (locationId: string, body: Settings, key: string) => bff<unknown>('PUT', `stringing/merchant/locations/${locationId}`, { body, idempotencyKey: key }),
  addString: (locationId: string, body: StringInput, key: string) => bff<unknown>('POST', `stringing/merchant/locations/${locationId}/strings`, { body, idempotencyKey: key }),
  patchString: (id: string, body: Partial<StringInput>, key: string) => bff<unknown>('PATCH', `stringing/merchant/strings/${id}`, { body, idempotencyKey: key }),
  queue: (locationId: string, filter: string, cursor?: string) => {
    const q = new URLSearchParams({ locationId, limit: '50' });
    if (filter === 'drop_off' || filter === 'collection') q.set('overdue', filter);
    else if (filter) q.set('status', filter);
    if (cursor) q.set('cursor', cursor);
    return bff<{ items: Job[]; nextCursor: string | null }>('GET', `stringing/merchant/orders?${q}`);
  },
  step: (id: string, step: Step, body: object, key: string) => bff<Job>('POST', `stringing/merchant/orders/${id}/${step}`, { body, idempotencyKey: key }),
};
