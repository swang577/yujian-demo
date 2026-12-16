'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import { routePost } from '@/lib/client-api';
import { initialOf } from '@/lib/initial';
import type { HouseholdSummary } from '@/modules/profiles/lib/types';
import { IconChevronDown, IconPlus } from './icons';
import { useI18n } from './i18n-provider';

/**
 * Always one tap away. Keyboard: Enter/Space/ArrowDown opens, arrows move, Home/End jump,
 * Enter selects, Escape closes and returns focus to the button.
 */
export function MemberSwitcher({ households, activeId }: { households: HouseholdSummary[]; activeId: string | null }) {
  const { t } = useI18n();
  const router = useRouter();
  const listId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const flat = households.flatMap((h) => h.members);
  const [cursor, setCursor] = useState(0);
  const active = flat.find((m) => m.id === activeId) ?? flat[0];

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  if (flat.length === 0) {
    return (
      <Link href="/family" className="switcher switcher-empty">
        <IconPlus size={18} />
        <span>{t('switcher.none')}</span>
      </Link>
    );
  }

  function openList() {
    setCursor(Math.max(0, flat.findIndex((m) => m.id === active?.id)));
    setOpen(true);
  }

  async function choose(index: number) {
    const member = flat[index];
    setOpen(false);
    button.current?.focus();
    if (!member || member.id === active?.id) return;
    const r = await routePost('/api/member', { memberId: member.id });
    if (r.ok) router.refresh();
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        openList();
      }
      return;
    }
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setCursor((c) => (c + 1) % flat.length);
        break;
      case 'ArrowUp':
        e.preventDefault();
        setCursor((c) => (c - 1 + flat.length) % flat.length);
        break;
      case 'Home':
        e.preventDefault();
        setCursor(0);
        break;
      case 'End':
        e.preventDefault();
        setCursor(flat.length - 1);
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        void choose(cursor);
        break;
      case 'Escape':
        e.preventDefault();
        setOpen(false);
        break;
      case 'Tab':
        setOpen(false);
        break;
    }
  }

  const positions = new Map(flat.map((member, index) => [member, index]));
  return (
    <div className="switcher-wrap" ref={root}>
      <button
        ref={button}
        type="button"
        className="switcher"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${listId}-${cursor}` : undefined}
        aria-label={`${t('switcher.label')}: ${active?.name ?? ''}`}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={onKeyDown}
      >
        <span className="avatar" aria-hidden="true">
          {initialOf(active?.name ?? '')}
        </span>
        <span className="switcher-name">{active?.name}</span>
        <IconChevronDown size={16} />
      </button>
      {open ? (
        <>
          <div className="switcher-scrim" aria-hidden="true" onClick={() => setOpen(false)} />
          <div className="switcher-pop">
            <p className="switcher-title">{t('switcher.label')}</p>
            <ul id={listId} role="listbox" aria-label={t('switcher.label')} className="switcher-list" tabIndex={-1}>
              {households.map((h) => (
                <li key={h.id} role="presentation">
                  {households.length > 1 ? <p className="switcher-group">{h.name}</p> : null}
                  <ul role="group" aria-label={h.name} className="switcher-group-list">
                    {h.members.map((m) => {
                      const i = positions.get(m)!;
                      return (
                        <li
                          key={m.id}
                          id={`${listId}-${i}`}
                          role="option"
                          aria-selected={m.id === active?.id}
                          className={`switcher-opt${i === cursor ? ' is-cursor' : ''}${m.id === active?.id ? ' is-active' : ''}`}
                          onMouseEnter={() => setCursor(i)}
                          onClick={() => void choose(i)}
                        >
                          <span className="avatar" aria-hidden="true">
                            {initialOf(m.name)}
                          </span>
                          <span className="switcher-opt-name">{m.name}</span>
                          {m.status === 'pending_consent' ? <span className="chip chip-warn">{t('switcher.pending')}</span> : null}
                        </li>
                      );
                    })}
                  </ul>
                </li>
              ))}
            </ul>
            <Link href="/family" className="switcher-manage" onClick={() => setOpen(false)}>
              {t('switcher.manage')}
            </Link>
          </div>
        </>
      ) : null}
    </div>
  );
}
