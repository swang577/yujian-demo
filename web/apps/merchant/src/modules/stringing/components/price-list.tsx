'use client';

import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ErrorNotice } from '@/components/error-notice';
import { LoadState } from '@/components/load-state';
import { ApiError } from '@/lib/bff-client';
import type { Locale } from '@/lib/i18n';
import { pick } from '@/lib/labels';
import { fenToYuanString, formatFen, parseYuanToFen } from '@/lib/money';
import { useAction } from '@/lib/use-action';
import { useLoad } from '@/lib/use-load';
import { stringingApi, type PriceList as List, type StringOption } from '../lib/api';

const NEW: List = { enabled: false, suspended: false, labourFeeFen: 3000, turnaroundHours: 24, dropOffDays: 7, collectDays: 30, note: null, strings: [] };

export function PriceList({ locale, role, locationId, api = stringingApi }: { locale: Locale; role: string; locationId: string; api?: typeof stringingApi }) {
  const L = pick(locale);
  const canEdit = role === 'owner' || role === 'manager';
  // a location that never offered stringing has no record yet
  const list = useLoad(locationId, () => api.priceList(locationId).catch((e) => {
    if (e instanceof ApiError && e.code === 'NOT_FOUND') return { ...NEW, unset: true };
    throw e;
  }));
  const data = list.data as (List & { unset?: boolean }) | null;
  const [editing, setEditing] = useState<{ option: StringOption | null } | null>(null);

  return (
    <>
      <LoadState locale={locale} loading={list.loading} error={list.error} onRetry={list.reload} has={data !== null} />
      {data ? (
        <>
          <section className="panel">
            <h2>{L('服务设置', 'Service settings')}</h2>
            {data.suspended ? <p className="notice notice-err">{L('平台已暂停本店接收新订单。', 'The platform has suspended new orders here.')}</p> : null}
            {data.unset ? <p className="notice notice-info">{L('本门店还没有开通穿线。填写并保存后即可添加球线。', 'Not set up yet. Save the settings, then add strings.')}</p> : null}
            <Settings locale={locale} canEdit={canEdit} initial={data} save={(body, key) => api.saveSettings(locationId, body, key)} onSaved={list.reload} />
          </section>
          <section className="panel">
            <div className="actions spread">
              <h2>{L('球线价目', 'Strings')}</h2>
              {canEdit ? <button type="button" className="btn btn-primary" disabled={data.unset} onClick={() => setEditing({ option: null })}>{L('添加球线', 'Add string')}</button> : null}
            </div>
            {data.strings.length === 0 ? <div className="empty"><b>{L('还没有球线', 'No strings yet')}</b></div> : (
              <div className="sheet table-scroll">
                <table className="stack">
                  <thead><tr><th>{L('球线', 'String')}</th><th>{L('线价', 'String price')}</th><th>{L('含工费', 'With labour')}</th><th>{L('磅数', 'Tension')}</th><th>{L('状态', 'Status')}</th><th>{L('操作', 'Action')}</th></tr></thead>
                  <tbody>
                    {data.strings.map((s) => (
                      <tr key={s.id}>
                        <th scope="row" data-label={L('球线', 'String')}>{s.brand} {s.name}</th>
                        <td className="num" data-label={L('线价', 'String price')}>{formatFen(s.priceFen)}</td>
                        <td className="num" data-label={L('含工费', 'With labour')}>{formatFen(s.priceFen + data.labourFeeFen)}</td>
                        <td className="num" data-label={L('磅数', 'Tension')}>{s.tensionMinLbs}–{s.tensionMaxLbs}</td>
                        <td data-label={L('状态', 'Status')}><span className={`chip ${s.active ? 'chip-ok' : 'chip-mute'}`}>{s.active ? L('在售', 'On sale') : L('已下架', 'Withdrawn')}</span></td>
                        <td data-label={L('操作', 'Action')}>{canEdit ? <button type="button" className="btn btn-sm" aria-label={`${L('编辑', 'Edit')} ${s.name}`} onClick={() => setEditing({ option: s })}>{L('编辑', 'Edit')}</button> : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      ) : null}
      {editing ? <StringForm locale={locale} option={editing.option} locationId={locationId} api={api} onClose={() => setEditing(null)} onDone={() => { setEditing(null); list.reload(); }} /> : null}
    </>
  );
}

function Settings({ locale, canEdit, initial, save, onSaved }: { locale: Locale; canEdit: boolean; initial: List; save: (body: Parameters<typeof stringingApi.saveSettings>[1], key: string) => Promise<unknown>; onSaved: () => void }) {
  const L = pick(locale);
  const [enabled, setEnabled] = useState(initial.enabled);
  const [fee, setFee] = useState(fenToYuanString(initial.labourFeeFen));
  const [hours, setHours] = useState(String(initial.turnaroundHours));
  const [drop, setDrop] = useState(String(initial.dropOffDays));
  const [collect, setCollect] = useState(String(initial.collectDays));
  const [note, setNote] = useState(initial.note ?? '');
  const act = useAction();
  const fen = parseYuanToFen(fee);
  const int = (v: string, max: number) => /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= max;
  const valid = fen !== null && fen <= 1_000_000 && int(hours, 720) && int(drop, 90) && int(collect, 365);

  async function submit() {
    if (!valid) return;
    const body = { enabled, labourFeeFen: fen!, turnaroundHours: Number(hours), dropOffDays: Number(drop), collectDays: Number(collect), note: note.trim() || null };
    if (await act.run(JSON.stringify(body), (key) => save(body, key))) onSaved();
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <label className="check"><input type="checkbox" checked={enabled} disabled={!canEdit} onChange={(e) => setEnabled(e.target.checked)} /> {L('接收穿线订单', 'Accept stringing orders')}</label>
      <div className="field-row">
        <label className="field"><span>{L('工费（元）', 'Labour (CNY)')}</span><input inputMode="decimal" value={fee} disabled={!canEdit} onChange={(e) => setFee(e.target.value)} /></label>
        <label className="field"><span>{L('交付时长（小时）', 'Turnaround (hours)')}</span><input inputMode="numeric" value={hours} disabled={!canEdit} onChange={(e) => setHours(e.target.value)} /></label>
        <label className="field"><span>{L('送拍期限（天）', 'Drop-off within (days)')}</span><input inputMode="numeric" value={drop} disabled={!canEdit} onChange={(e) => setDrop(e.target.value)} /></label>
        <label className="field"><span>{L('取拍期限（天）', 'Collect within (days)')}</span><input inputMode="numeric" value={collect} disabled={!canEdit} onChange={(e) => setCollect(e.target.value)} /></label>
      </div>
      <label className="field"><span>{L('给客户的说明（选填）', 'Note to customers (optional)')}</span><input value={note} maxLength={500} disabled={!canEdit} onChange={(e) => setNote(e.target.value)} /></label>
      {act.error ? <ErrorNotice error={act.error} locale={locale} /> : null}
      {canEdit ? <button type="submit" className="btn btn-primary" disabled={!valid || act.busy}>{L('保存设置', 'Save settings')}</button> : <small className="help">{L('只读：由业主或经理修改。', 'Read only: owners and managers edit.')}</small>}
    </form>
  );
}

function StringForm({ locale, option, locationId, api, onClose, onDone }: { locale: Locale; option: StringOption | null; locationId: string; api: typeof stringingApi; onClose: () => void; onDone: () => void }) {
  const L = pick(locale);
  const [brand, setBrand] = useState(option?.brand ?? '');
  const [name, setName] = useState(option?.name ?? '');
  const [price, setPrice] = useState(option ? fenToYuanString(option.priceFen) : '');
  const [min, setMin] = useState(String(option?.tensionMinLbs ?? 18));
  const [max, setMax] = useState(String(option?.tensionMaxLbs ?? 30));
  const [active, setActive] = useState(option?.active ?? true);
  const act = useAction();
  const fen = parseYuanToFen(price);
  const lbs = (v: string) => Number(v) >= 10 && Number(v) <= 80 && Number(v) * 2 === Math.round(Number(v) * 2);
  const valid = brand.trim() && name.trim() && fen !== null && lbs(min) && lbs(max) && Number(min) <= Number(max);

  async function save() {
    const body = { brand: brand.trim(), name: name.trim(), priceFen: fen!, tensionMinLbs: Number(min), tensionMaxLbs: Number(max) };
    const res = await act.run(JSON.stringify([option?.id, body, active]), (key) => (option ? api.patchString(option.id, { ...body, active }, key) : api.addString(locationId, body, key)));
    if (res) onDone();
  }

  return (
    <ConfirmDialog locale={locale} open title={option ? L('编辑球线', 'Edit string') : L('添加球线', 'Add string')} confirmLabel={L('保存', 'Save')} busy={act.busy} disabled={!valid} error={act.error} onConfirm={() => void save()} onClose={onClose}>
      <div className="field-row">
        <label className="field"><span>{L('品牌', 'Brand')}</span><input value={brand} maxLength={40} onChange={(e) => setBrand(e.target.value)} /></label>
        <label className="field"><span>{L('型号', 'Model')}</span><input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></label>
      </div>
      <div className="field-row">
        <label className="field"><span>{L('线价（元）', 'Price (CNY)')}</span><input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></label>
        <label className="field"><span>{L('最低磅数', 'Min lbs')}</span><input inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} /></label>
        <label className="field"><span>{L('最高磅数', 'Max lbs')}</span><input inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value)} /></label>
      </div>
      {option ? <label className="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> {L('在售', 'On sale')}</label> : null}
    </ConfirmDialog>
  );
}
