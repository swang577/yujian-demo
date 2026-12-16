import { ApiError, bff, pageTenantHeader } from '@/lib/bff-client';

export type Student = { memberId: string; name: string; who: string; status: string; guardianName: string | null; guardianPhoneMasked: string | null };
export type Counts = { appBookings: number; deskBookings: number; classEnrollments: number; checkIns: number; cancellations: number; noShows: number; activeUsers: number };
export type Dashboard = { from: string; to: string; days: Array<Counts & { date: string }>; totals: Counts };
export type ImportResult = {
  dryRun: boolean;
  committed: boolean;
  summary: { rows: number; errorRows: number; accountsCreated: number; membersCreated: number; packagesCreated: number; packagesUnchanged: number; cardsCreated: number; cardsUnchanged: number; sessionsAdded: number; cardFenAdded: number };
  errors: Array<{ row: number; column: string | null; code: string }>;
};

/** A file from the proxy, so an error shows as a message and never as a downloaded JSON body. */
export async function downloadFile(path: string, filename: string): Promise<void> {
  const res = await fetch(`/api/bff/${path}`, { headers: pageTenantHeader(), credentials: 'same-origin' });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: { code?: string } };
    throw new ApiError(body.error?.code ?? 'INTERNAL_ERROR', res.status);
  }
  const url = URL.createObjectURL(await res.blob());
  const link = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export const recordsApi = {
  // POST so a searched name is never in a browser-visible URL; the proxy turns it into the backend's GET
  students: (q: string, offset: number) => bff<{ students: Student[]; nextOffset: number | null }>('POST', 'venue-records/students', { body: { q, offset } }),
  reveal: (memberId: string, reason: string) => bff<{ guardianName: string | null; guardianPhone: string | null }>('POST', `venue-records/students/${memberId}/contact-reveal`, { body: { reason } }),
  dashboard: (from: string, to: string) => bff<Dashboard>('GET', `venue-records/dashboard?from=${from}&to=${to}`),
  importMembers: (body: { fileBase64: string; format: 'xlsx' | 'csv'; dryRun: boolean }, key: string) => bff<ImportResult>('POST', 'member-import', { body, idempotencyKey: key }),
  download: downloadFile,
};
