'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import type { Locale } from '@/lib/i18n';
import { pick, sportName } from '@/lib/labels';
import { formatFen, parseYuanToFen } from '@/lib/money';
import { useAction } from '@/lib/use-action';
import { packagesApi, type PackageProduct } from '../lib/api';

export function PackagesView({
  locale,
  role,
  products,
  templates,
  sports,
  api = packagesApi,
}: {
  locale: Locale;
  role: string;
  products: PackageProduct[];
  templates: Array<{ id: string; name: string }>;
  sports: string[];
  api?: typeof packagesApi;
}) {
  const L = pick(locale);
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [saved, setSaved] = useState(false);
  const canManage = role === 'owner' || role === 'manager';
  const applies = (p: PackageProduct) => {
    const parts = [
      ...(p.applicableTemplateIds ?? []).map((id) => templates.find((t) => t.id === id)?.name ?? L('班课', 'Class')),
      ...(p.applicableLessonTypes?.includes('private') ? [L('私教', 'Private lessons')] : []),
    ];
    return parts.length ? parts.join(L('、', ', ')) : L('不限', 'Any');
  };

  return (
    <>
      <div aria-live="polite">{saved ? <div className="notice notice-ok">{L('课包已上架。', 'Package is on sale.')}</div> : null}</div>
      <section className="panel" aria-labelledby="pk-h">
        <div className="actions spread">
          <h2 id="pk-h">{L('在售课包', 'Packages on sale')}</h2>
          {canManage ? <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>{L('新建课包', 'New package')}</button> : null}
        </div>
        <p className="sub">{L('学员在用户端购买。学员余额在“班课”名单里查看和调整。暂无下架或改价接口。', 'Members buy in the player app. See and correct balances from a class roster. There is no API to withdraw or reprice a package yet.')}</p>
        {products.length === 0 ? (
          <div className="empty"><b>{L('还没有课包', 'No packages yet')}</b></div>
        ) : (
          <div className="sheet table-scroll">
            <table className="stack">
              <thead><tr><th>{L('名称', 'Name')}</th><th>{L('次数', 'Sessions')}</th><th>{L('价格', 'Price')}</th><th>{L('有效期', 'Valid for')}</th><th>{L('适用', 'Applies to')}</th></tr></thead>
              <tbody>
                {products.map((p) => (
                  <tr key={p.id}>
                    <th scope="row" data-label={L('名称', 'Name')}>{p.name}<small className="help">{sportName(p.sportId, locale)}</small></th>
                    <td data-label={L('次数', 'Sessions')} className="num">{p.sessionCount}</td>
                    <td data-label={L('价格', 'Price')} className="num">{formatFen(p.priceFen)}</td>
                    <td data-label={L('有效期', 'Valid for')}>{p.validityDays} {L('天', 'days')}</td>
                    <td data-label={L('适用', 'Applies to')} className="wrap">{applies(p)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {creating ? (
        <ProductForm locale={locale} templates={templates} sports={sports} api={api} onClose={() => setCreating(false)} onDone={() => { setCreating(false); setSaved(true); router.refresh(); }} />
      ) : null}
    </>
  );
}

function ProductForm({
  locale,
  templates,
  sports,
  api,
  onClose,
  onDone,
}: {
  locale: Locale;
  templates: Array<{ id: string; name: string }>;
  sports: string[];
  api: typeof packagesApi;
  onClose: () => void;
  onDone: () => void;
}) {
  const L = pick(locale);
  const [name, setName] = useState('');
  const [sport, setSport] = useState(sports[0] ?? 'badminton');
  const [count, setCount] = useState('10');
  const [price, setPrice] = useState('');
  const [days, setDays] = useState('90');
  const [chosen, setChosen] = useState<string[]>([]);
  const [lessons, setLessons] = useState(false);
  const [review, setReview] = useState(false);
  const act = useAction();
  const fen = parseYuanToFen(price);
  const whole = (v: string, max: number) => /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= max;
  const valid = name.trim().length > 0 && fen !== null && fen <= 100_000_000 && whole(count, 10_000) && whole(days, 3650);

  async function submit() {
    if (!review) {
      setReview(true);
      return;
    }
    const body = {
      name: name.trim(),
      sportId: sport,
      sessionCount: Number(count),
      priceFen: fen!,
      validityDays: Number(days),
      applicableTemplateIds: chosen.length ? chosen : null,
      applicableLessonTypes: lessons ? ['private'] : null,
    };
    const res = await act.run(JSON.stringify(body), (key) => api.createProduct(body, key));
    if (res) onDone();
  }

  return (
    <ConfirmDialog locale={locale} open title={L('新建课包', 'New package')} confirmLabel={review ? L('确认上架', 'Put on sale') : L('下一步', 'Review')} busy={act.busy} disabled={!valid} error={act.error} onConfirm={() => void submit()} onClose={onClose}>
      {review ? (
        <>
          <dl className="kv">
            <dt>{L('名称', 'Name')}</dt><dd>{name.trim()}</dd>
            <dt>{L('价格', 'Price')}</dt><dd className="num">{formatFen(fen ?? 0)}</dd>
            <dt>{L('次数 / 有效期', 'Sessions / days')}</dt><dd>{count} / {days}</dd>
          </dl>
          <p className="notice notice-warn">{L('上架后学员立即可以购买，目前无法下架或改价。', 'Members can buy it at once. It cannot be withdrawn or repriced yet.')}</p>
          <button type="button" className="btn btn-sm" onClick={() => setReview(false)}>{L('返回修改', 'Back to edit')}</button>
        </>
      ) : (
        <>
          <label className="field"><span>{L('名称', 'Name')}</span><input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></label>
          <div className="field-row">
            <label className="field"><span>{L('项目', 'Sport')}</span><select value={sport} onChange={(e) => setSport(e.target.value)}>{sports.map((s) => <option key={s} value={s}>{sportName(s, locale)}</option>)}</select></label>
            <label className="field"><span>{L('价格（元）', 'Price (CNY)')}</span><input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></label>
          </div>
          <div className="field-row">
            <label className="field"><span>{L('次数', 'Sessions')}</span><input inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value.trim())} /></label>
            <label className="field"><span>{L('有效天数', 'Valid days')}</span><input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value.trim())} /></label>
          </div>
          <div className="step">{L('适用范围（不选为不限）', 'Applies to (none means any)')}</div>
          <div className="days-check">
            {templates.map((t) => (
              <label key={t.id} className="check">
                <input type="checkbox" checked={chosen.includes(t.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, t.id] : chosen.filter((x) => x !== t.id))} />
                {t.name}
              </label>
            ))}
            <label className="check"><input type="checkbox" checked={lessons} onChange={(e) => setLessons(e.target.checked)} />{L('私教课', 'Private lessons')}</label>
          </div>
        </>
      )}
    </ConfirmDialog>
  );
}
