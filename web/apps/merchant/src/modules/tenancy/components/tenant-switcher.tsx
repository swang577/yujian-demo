'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ErrorNotice } from '@/components/error-notice';
import type { Locale } from '@/lib/i18n';
import { isSelectable, type TenantInfo } from '@/lib/tenant';
import { tenancyApi } from '../lib/api';
import type { Role } from '../lib/types';
import { tt } from '../messages';

/** Rail identity block: venue name and role chip; a listbox switcher when the user has several tenants. */
export function TenantSwitcher({
  locale,
  tenants,
  activeId,
  venueName,
  venueSub,
  onSwitched,
  api = tenancyApi,
}: {
  locale: Locale;
  tenants: TenantInfo[];
  activeId: string | null;
  venueName: string | null;
  venueSub: string | null;
  onSwitched?: () => void;
  api?: Pick<typeof tenancyApi, 'selectTenant'>;
}) {
  const t = tt(locale);
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const active = tenants.find((x) => x.id === activeId);
  const name = venueName ?? active?.displayName ?? null;
  const roleLabel = (role: string) => t.roles[role as Role] ?? role;

  useEffect(() => {
    if (open) list.current?.focus();
  }, [open]);

  const body = (
    <>
      <b>{name ?? t.tenantSwitch}</b>
      {venueSub ? <span>{venueSub}</span> : null}
      {active ? <em className="rail-role">{roleLabel(active.role)}</em> : null}
    </>
  );

  if (tenants.length <= 1) return name ? <div className="rail-venue">{body}</div> : null;

  function show() {
    setError(null);
    setCursor(Math.max(0, tenants.findIndex((x) => x.id === activeId)));
    setOpen(true);
  }
  function close() {
    setOpen(false);
    button.current?.focus();
  }

  async function choose(tenant: TenantInfo | undefined) {
    if (!tenant || !isSelectable(tenant) || busy) return;
    if (tenant.id === activeId) return close();
    setBusy(true);
    setError(null);
    try {
      await api.selectTenant(tenant.id);
      close();
      onSwitched?.();
      router.refresh();
    } catch (e) {
      setError(e);
      close();
    } finally {
      setBusy(false);
    }
  }

  function onListKey(e: KeyboardEvent) {
    const last = tenants.length - 1;
    const moves: Record<string, number> = { ArrowDown: Math.min(last, cursor + 1), ArrowUp: Math.max(0, cursor - 1), Home: 0, End: last };
    if (e.key in moves) {
      e.preventDefault();
      setCursor(moves[e.key]!);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      void choose(tenants[cursor]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  }

  return (
    <div
      className="switcher"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <button
        ref={button}
        type="button"
        className="rail-venue-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${t.tenantSwitch}: ${name ?? ''}${active ? ` (${roleLabel(active.role)})` : ''}`}
        disabled={busy}
        onClick={() => (open ? close() : show())}
      >
        {body}
      </button>
      {open ? (
        <ul ref={list} role="listbox" tabIndex={-1} aria-label={t.tenantSwitch} aria-activedescendant={`tenant-${tenants[cursor]?.id}`} onKeyDown={onListKey}>
          {tenants.map((x, i) => {
            const usable = isSelectable(x);
            return (
              <li
                key={x.id}
                id={`tenant-${x.id}`}
                role="option"
                aria-selected={x.id === activeId}
                aria-disabled={!usable}
                data-active={i === cursor}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setCursor(i)}
                onClick={() => void choose(x)}
              >
                {x.displayName}
                <small>
                  {[t.tenantTypes[x.type] ?? x.type, roleLabel(x.role), t.tenantStatus[x.status] ?? x.status, x.type !== 'venue' && x.type !== 'club' ? t.tenantSoon : null]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </li>
            );
          })}
        </ul>
      ) : null}
      {error ? <ErrorNotice error={error} locale={locale} /> : null}
    </div>
  );
}
