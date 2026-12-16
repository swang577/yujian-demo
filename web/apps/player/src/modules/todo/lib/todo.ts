import type { DictKey } from '@/lib/i18n';
import type { Member, MemberSummary } from '@/modules/profiles/lib/types';

export type TodoItem = {
  id: string;
  kind: 'consent' | 'documents' | 'body' | 'sport' | 'inbox' | 'extra';
  labelKey: DictKey;
  vars?: Record<string, string | number>;
  href: string;
  /** Items whose destination is not built yet are shown but not linked. */
  disabled?: boolean;
  urgent?: boolean;
};

export type TodoState = {
  members: MemberSummary[];
  /** Full member records for active members (first 8), keyed by id. */
  details: Record<string, Pick<Member, 'body'> | undefined>;
  requiredPending: Array<{ documentId: string; version: string }>;
  unread: number | null;
};

/** Registry so later work packages (gear alerts in P4) can append items without touching home. */
type Provider = (state: TodoState) => TodoItem[];
const providers: Provider[] = [];
export function registerTodoProvider(provider: Provider): void {
  if (!providers.includes(provider)) providers.push(provider);
}
export function resetTodoProviders(): void {
  providers.length = 0;
}

/** Ordered by urgency; every item is derived from live data, none is hard-coded. */
export function buildTodoItems(state: TodoState): TodoItem[] {
  const items: TodoItem[] = [];
  for (const m of state.members.filter((x) => x.status === 'pending_consent')) {
    items.push({ id: `consent:${m.id}`, kind: 'consent', labelKey: 'todo.consent', vars: { name: m.name }, href: `/family/members/${m.id}/consent`, urgent: true });
  }
  if (state.requiredPending.length > 0) {
    items.push({ id: 'documents', kind: 'documents', labelKey: 'todo.documents', href: '/me/privacy#required', urgent: true });
  }
  const active = state.members.filter((x) => x.status === 'active');
  for (const m of active) {
    const detail = state.details[m.id];
    if (detail && detail.body.h === null) {
      items.push({ id: `body:${m.id}`, kind: 'body', labelKey: 'todo.body', vars: { name: m.name }, href: `/family/members/${m.id}/body` });
    }
  }
  for (const m of active) {
    if (!m.sport) {
      items.push({ id: `sport:${m.id}`, kind: 'sport', labelKey: 'todo.sport', vars: { name: m.name }, href: `/family/members/${m.id}` });
    }
  }
  if (state.unread && state.unread > 0) {
    items.push({ id: 'inbox', kind: 'inbox', labelKey: 'todo.inbox', vars: { n: state.unread }, href: '/notifications' });
  }
  for (const provider of providers) items.push(...provider(state));
  return items;
}
