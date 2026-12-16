'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Dialog } from '@/components/dialog';
import { ErrorNotice } from '@/components/error-notice';
import { ApiError } from '@/lib/bff-client';
import { KeyHolder } from '@/lib/idempotency';
import { common, fmt, type Locale } from '@/lib/i18n';
import { useCooldown } from '@/lib/use-cooldown';
import { tenancyApi } from '../lib/api';
import { assignableRoles, isLastActiveOwner, memberLabel, normalizePhone } from '../lib/staff';
import { ROLES, type InviteResult, type Role, type StaffRow } from '../lib/types';
import { tt } from '../messages';
import { InviteCard } from './invite-card';

type Pending = { row: StaffRow; kind: 'role'; role: Role } | { row: StaffRow; kind: 'status'; status: 'active' | 'inactive' };

export function StaffView({
  locale,
  tenantId,
  myRole,
  meId,
  rows,
  canWrite,
  origin,
  api = tenancyApi,
}: {
  locale: Locale;
  tenantId: string;
  myRole: string;
  meId: string | null;
  rows: StaffRow[];
  canWrite: boolean;
  origin: string;
  api?: Pick<typeof tenancyApi, 'invite' | 'patchStaff'>;
}) {
  const t = tt(locale);
  const c = common(locale);
  const router = useRouter();
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<Role>('front_desk');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [inviteError, setInviteError] = useState<unknown>(null);
  const [invite, setInvite] = useState<InviteResult | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [newRole, setNewRole] = useState<Record<string, Role>>({});
  const [done, setDone] = useState(false);
  const inviteKeys = useRef(new KeyHolder());
  const patchKeys = useRef(new KeyHolder());
  const cooldown = useCooldown();

  const parsed = normalizePhone(phone);
  const options = assignableRoles(myRole);

  async function sendInvite(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    setInvite(null);
    if (!parsed.ok) return;
    setBusy(true);
    setInviteError(null);
    try {
      const body = { phone: parsed.e164, role };
      const res = await api.invite(tenantId, body, inviteKeys.current.keyFor(JSON.stringify(body)));
      inviteKeys.current.reset();
      setInvite(res);
      setPhone('');
      setTouched(false);
    } catch (err) {
      setInviteError(err);
      if (err instanceof ApiError && err.code === 'RATE_LIMITED') cooldown.trigger();
    } finally {
      setBusy(false);
    }
  }

  async function applyPending() {
    if (!pending) return;
    setBusy(true);
    setError(null);
    setDone(false);
    const body = pending.kind === 'role' ? { role: pending.role } : { status: pending.status };
    try {
      await api.patchStaff(tenantId, pending.row.id, body, patchKeys.current.keyFor(JSON.stringify({ id: pending.row.id, ...body })));
      patchKeys.current.reset();
      setPending(null);
      setDone(true);
      router.refresh();
    } catch (err) {
      setError(err);
      setPending(null);
    } finally {
      setBusy(false);
    }
  }

  const statusLabel = (s: string) => (s === 'active' ? t.active : s === 'inactive' ? t.inactive : s);

  return (
    <>
      <section className="panel" aria-labelledby="st-h">
        <div className="actions" style={{ justifyContent: 'space-between' }}>
          <h2 id="st-h">{t.staffTitle}</h2>
          {!canWrite ? <span className="chip chip-mute">{t.readonlyChip}</span> : null}
        </div>
        <p className="sub">{t.staffSub}</p>
        <div className="sheet table-scroll" style={{ marginTop: 6 }}>
          <table className="stack">
            <thead>
              <tr>
                <th scope="col">{t.colMember}</th>
                <th scope="col">{t.colRole}</th>
                <th scope="col">{t.colStatus}</th>
                {canWrite ? <th scope="col">{t.colActions}</th> : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const last = isLastActiveOwner(r, rows);
                const isMe = r.id === meId;
                return (
                  <tr key={r.id}>
                    <th scope="row" data-label={t.colMember}>
                      {memberLabel(r, null, locale)}
                      {isMe ? <span className="chip chip-ok" style={{ marginLeft: 8 }}>{t.me}</span> : null}
                    </th>
                    <td data-label={t.colRole}><span className={`chip ${r.role === 'owner' ? 'chip-plat' : 'chip-mute'}`}>{t.roles[r.role] ?? r.role}</span></td>
                    <td data-label={t.colStatus}><span className={`chip ${r.status === 'active' ? 'chip-ok' : 'chip-warn'}`}>{statusLabel(r.status)}</span></td>
                    {canWrite ? (
                      <td data-label={t.colActions} className="wrap">
                        {last ? (
                          <small className="help">{t.lastOwner}</small>
                        ) : r.role === 'owner' && myRole !== 'owner' ? (
                          <small className="help">{t.ownerOnly}</small>
                        ) : (
                          <div className="actions">
                            <label className="sr-only" htmlFor={`role-${r.id}`} style={{ position: 'absolute', left: -9999 }}>{t.rolePick}</label>
                            <select
                              id={`role-${r.id}`}
                              className="timeinput"
                              value={newRole[r.id] ?? r.role}
                              onChange={(e) => setNewRole({ ...newRole, [r.id]: e.target.value as Role })}
                            >
                              {ROLES.filter((x) => options.includes(x) || x === r.role).map((x) => (
                                <option key={x} value={x}>{t.roles[x]}</option>
                              ))}
                            </select>
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={(newRole[r.id] ?? r.role) === r.role}
                              aria-label={`${t.changeRole} ${memberLabel(r, meId, locale)}`}
                              onClick={() => setPending({ row: r, kind: 'role', role: newRole[r.id] ?? r.role })}
                            >
                              {t.changeRole}
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              aria-label={`${r.status === 'active' ? t.deactivate : t.reactivate} ${memberLabel(r, meId, locale)}`}
                              onClick={() => setPending({ row: r, kind: 'status', status: r.status === 'active' ? 'inactive' : 'active' })}
                            >
                              {r.status === 'active' ? t.deactivate : t.reactivate}
                            </button>
                          </div>
                        )}
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div aria-live="polite">{done ? <div className="notice notice-ok">{t.saved}</div> : null}</div>
        {error ? <ErrorNotice error={error} locale={locale} /> : null}
      </section>

      {canWrite ? (
        <section className="panel" aria-labelledby="inv-h">
          <h2 id="inv-h">{t.inviteTitle}</h2>
          <form onSubmit={sendInvite} noValidate style={{ maxWidth: 520 }}>
            <div className="field">
              <label htmlFor="inv-phone">{t.invitePhone}</label>
              <input
                id="inv-phone"
                inputMode="tel"
                autoComplete="off"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                aria-invalid={touched && !parsed.ok ? true : undefined}
                aria-describedby="inv-phone-e"
              />
              {touched && !parsed.ok ? <small id="inv-phone-e" className="err" role="alert">{t.invitePhoneBad}</small> : null}
            </div>
            <div className="field">
              <label htmlFor="inv-role">{t.inviteRole}</label>
              <select id="inv-role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
                {options.map((x) => (
                  <option key={x} value={x}>{t.roles[x]}</option>
                ))}
              </select>
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy || cooldown.locked}>{t.inviteSend}</button>
          </form>
          {inviteError ? <ErrorNotice error={inviteError} locale={locale} /> : null}
          {invite ? <InviteCard locale={locale} result={invite} origin={origin || window.location.origin} /> : null}
        </section>
      ) : null}

      <Dialog
        open={pending !== null}
        title={pending?.kind === 'role' ? t.roleConfirmTitle : pending?.kind === 'status' && pending.status === 'inactive' ? t.deactivateTitle : t.reactivateTitle}
        closeLabel={c.close}
        onClose={() => setPending(null)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setPending(null)}>{c.cancel}</button>
            <button
              type="button"
              className={`btn ${pending?.kind === 'status' && pending.status === 'inactive' ? 'btn-danger' : 'btn-primary'}`}
              data-autofocus
              disabled={busy}
              onClick={applyPending}
            >
              {t.confirm}
            </button>
          </>
        }
      >
        {pending?.kind === 'role' ? <p>{fmt(t.roleConfirm, { role: t.roles[pending.role] })}</p> : null}
        {pending?.kind === 'status' ? <p>{pending.status === 'inactive' ? t.deactivateBody : t.reactivateBody}</p> : null}
      </Dialog>
    </>
  );
}
