'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ErrorNotice } from '@/components/error-notice';
import { common, type Locale } from '@/lib/i18n';
import { pick } from '@/lib/labels';
import type { TenantInfo } from '@/lib/tenant';
import { useAction } from '@/lib/use-action';
import { normalizePhone } from '@/modules/tenancy/lib/staff';
import { businessApi, uploadImage, type EntityMerchant, type LegalEntity, type LegalPatch } from '../lib/api';

const USCC = /^[0-9A-HJ-NPQRTUWXY]{18}$/;
const STATUS: Record<string, [string, string]> = {
  draft: ['草稿', 'Draft'],
  submitted: ['审核中', 'In review'],
  verified: ['已通过', 'Verified'],
  rejected: ['未通过', 'Rejected'],
  suspended: ['已暂停', 'Suspended'],
};
const TYPES: Record<string, [string, string]> = {
  venue: ['场馆', 'Venue'],
  club: ['俱乐部', 'Club'],
  store: ['门店', 'Store'],
  organizer: ['赛事组织', 'Organiser'],
};

export function BusinessView({ locale, tenants, api = businessApi, upload = uploadImage }: { locale: Locale; tenants: TenantInfo[]; api?: typeof businessApi; upload?: typeof uploadImage }) {
  const L = pick(locale);
  const router = useRouter();
  const label = (map: Record<string, [string, string]>, k: string) => (map[k] ? L(map[k]![0], map[k]![1]) : k);
  return (
    <>
      <section className="panel">
        <h2>{L('我的商户', 'My merchants')}</h2>
        {tenants.length === 0 ? <p className="help-text">{L('这个账号还没有商户。在下面申请入驻。', 'No merchant on this account yet. Apply below.')}</p> : null}
        {tenants.map((t) => (
          <article key={t.id} className="post">
            <h3>
              {t.displayName} <span className={`chip ${t.status === 'verified' ? 'chip-ok' : 'chip-warn'}`}>{label(STATUS, t.status)}</span>
            </h3>
            <small className="help">{label(TYPES, t.type)}</small>
            <TenantActions locale={locale} tenant={t} api={api} onDone={() => router.refresh()} />
          </article>
        ))}
      </section>
      <Apply locale={locale} api={api} upload={upload} onDone={() => router.refresh()} />
    </>
  );
}

function TenantActions({ locale, tenant, api, onDone }: { locale: Locale; tenant: TenantInfo; api: typeof businessApi; onDone: () => void }) {
  const L = pick(locale);
  const owner = tenant.role === 'owner';
  const manage = owner || tenant.role === 'manager';
  const editable = manage && (tenant.status === 'draft' || tenant.status === 'submitted');
  const [open, setOpen] = useState<'rename' | 'location' | 'submit' | null>(null);
  const [name, setName] = useState(tenant.displayName);
  const [locName, setLocName] = useState('');
  const [address, setAddress] = useState('');
  const [note, setNote] = useState('');
  const act = useAction();

  async function run() {
    let res = null;
    if (open === 'rename') res = await act.run(`rename|${name.trim()}`, (key) => api.rename(tenant.id, name.trim(), key));
    if (open === 'location') res = await act.run(`loc|${locName}|${address}`, (key) => api.addLocation(tenant.id, { name: locName.trim(), addressLine: address.trim(), isPrimary: true }, key));
    if (open === 'submit') res = await act.run('submit', (key) => api.submit(tenant.id, key));
    if (res) {
      setNote(open === 'submit' ? L('已提交审核。', 'Submitted for review.') : L('已保存。', 'Saved.'));
      setOpen(null);
      onDone();
    }
  }
  const show = (v: typeof open) => {
    act.clear();
    setNote('');
    setOpen(v);
  };

  if (!editable) {
    return <p className="help-text">{tenant.status === 'verified' ? L('已通过审核，名称和资料由平台维护，这里不能修改。', 'Verified: the name and details are kept by the platform and cannot be edited here.') : L('当前角色或状态下不能修改。', 'Not editable for your role or status.')}</p>;
  }
  return (
    <>
      <div className="actions">
        <button type="button" className="btn btn-sm" onClick={() => show('rename')}>{L('改名', 'Rename')}</button>
        {tenant.status === 'draft' ? <button type="button" className="btn btn-sm" onClick={() => show('location')}>{L('添加门店地址', 'Add address')}</button> : null}
        {tenant.status === 'draft' && owner ? <button type="button" className="btn btn-sm btn-primary" onClick={() => show('submit')}>{L('提交审核', 'Submit for review')}</button> : null}
      </div>
      <p aria-live="polite" className="help-text">{note}</p>
      <ConfirmDialog
        locale={locale}
        open={open !== null}
        title={open === 'rename' ? L('修改商户名称', 'Rename merchant') : open === 'location' ? L('添加门店地址', 'Add address') : L('提交入驻审核？', 'Submit for review?')}
        confirmLabel={open === 'submit' ? L('确认提交', 'Submit') : common(locale).save}
        busy={act.busy}
        disabled={(open === 'rename' && !name.trim()) || (open === 'location' && (!locName.trim() || !address.trim()))}
        error={act.error}
        onConfirm={() => void run()}
        onClose={() => setOpen(null)}
      >
        {open === 'rename' ? <label className="field"><span>{L('名称', 'Name')}</span><input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></label> : null}
        {open === 'location' ? (
          <>
            <label className="field"><span>{L('门店名称', 'Location name')}</span><input value={locName} maxLength={80} onChange={(e) => setLocName(e.target.value)} /></label>
            <label className="field"><span>{L('详细地址', 'Full address')}</span><input value={address} maxLength={200} onChange={(e) => setAddress(e.target.value)} /></label>
          </>
        ) : null}
        {open === 'submit' ? <p>{L('提交后草稿进入平台审核，审核期间不能添加地址，也不能撤回。主体资料、营业执照和门店地址需要齐全。', 'The draft goes to platform review and cannot be withdrawn. Entity details, licence and address must be complete.')}</p> : null}
      </ConfirmDialog>
    </>
  );
}

function Apply({ locale, api, upload, onDone }: { locale: Locale; api: typeof businessApi; upload: typeof uploadImage; onDone: () => void }) {
  const L = pick(locale);
  const [legalName, setLegalName] = useState('');
  const [existing, setExisting] = useState('');
  const [entity, setEntity] = useState<LegalEntity | null>(null);
  const [entityId, setEntityId] = useState('');
  const [merchants, setMerchants] = useState<EntityMerchant[] | null>(null);
  const [form, setForm] = useState({ uscc: '', legalRepresentativeName: '', contactPhone: '', bankAccountName: '' });
  const [license, setLicense] = useState<string | null>(null);
  const [type, setType] = useState('venue');
  const [displayName, setDisplayName] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [note, setNote] = useState('');
  const entityAct = useAction();
  const patchAct = useAction();
  const fileAct = useAction();
  const tenantAct = useAction();

  async function open(id: string) {
    const res = await entityAct.run(`load|${id}`, () => api.entityMerchants(id));
    if (res) {
      setEntityId(id);
      setEntity(null);
      setMerchants(res.value.merchants);
    }
  }
  async function create() {
    const res = await entityAct.run(`new|${legalName.trim()}`, (key) => api.createEntity(legalName.trim(), key));
    if (res) {
      setEntityId(res.value.id);
      setEntity(res.value);
      setMerchants([]);
    }
  }
  // the backend only accepts +86 form
  const phone = form.contactPhone.trim() ? normalizePhone(form.contactPhone.trim()) : null;
  const badUscc = form.uscc.trim() !== '' && !USCC.test(form.uscc.trim());
  const bad = badUscc || phone?.ok === false;
  const patchBody = (): LegalPatch => {
    const body: LegalPatch = {};
    for (const [k, v] of Object.entries(form)) if (v.trim()) body[k as keyof LegalPatch] = v.trim();
    if (phone?.ok) body.contactPhone = phone.e164;
    if (license) body.businessLicenseAssetId = license;
    return body;
  };
  async function save() {
    const body = patchBody();
    setNote('');
    const res = await patchAct.run(JSON.stringify(body), (key) => api.patchEntity(entityId, body, key));
    if (res) {
      setEntity(res.value);
      setForm({ uscc: '', legalRepresentativeName: '', contactPhone: '', bankAccountName: '' });
      setNote(L('主体资料已保存。', 'Entity details saved.'));
    }
  }
  async function pickFile(file: File | undefined) {
    if (!file) return;
    setLicense(null);
    const res = await fileAct.run(`${file.name}|${file.size}`, () => upload(file, 'id_document'));
    if (res) setLicense(res.value.assetId);
  }
  async function createTenant() {
    const body = { type, displayName: displayName.trim(), legalEntityId: entityId };
    const res = await tenantAct.run(JSON.stringify(body), (key) => api.createTenant(body, key));
    if (res) {
      setConfirm(false);
      setDisplayName('');
      setNote(L('商户草稿已建立，请在上方添加门店地址后提交审核。', 'Draft created. Add an address above, then submit it.'));
      onDone();
    }
  }
  const field = (k: keyof typeof form, zh: string, en: string, max: number) => (
    <label className="field">
      <span>{L(zh, en)}</span>
      <input autoComplete="off" value={form[k]} maxLength={max} aria-invalid={(k === 'uscc' && badUscc) || (k === 'contactPhone' && phone?.ok === false)} onChange={(e) => setForm({ ...form, [k]: k === 'uscc' ? e.target.value.toUpperCase() : e.target.value })} />
    </label>
  );

  return (
    <section className="panel">
      <h2>{L('入驻申请', 'Apply to join')}</h2>
      <p className="sub">{L('先建立经营主体，再开商户。平台审核通过后即可在后台经营。', 'Create the legal entity, then the merchant. The platform reviews it before you can operate.')}</p>
      <div className="step">{L('1. 经营主体', '1. Legal entity')}</div>
      <div className="field-row">
        <label className="field"><span>{L('新主体名称（营业执照全称）', 'New entity name')}</span><input value={legalName} maxLength={120} onChange={(e) => setLegalName(e.target.value)} /></label>
        <label className="field"><span>{L('或填写已有主体编号', 'Or an existing entity id')}</span><input value={existing} maxLength={36} onChange={(e) => setExisting(e.target.value.trim())} /></label>
      </div>
      <div className="actions">
        <button type="button" className="btn" disabled={!legalName.trim() || entityAct.busy} onClick={() => void create()}>{L('建立主体', 'Create entity')}</button>
        <button type="button" className="btn" disabled={existing.length !== 36 || entityAct.busy} onClick={() => void open(existing)}>{L('打开已有主体', 'Open entity')}</button>
      </div>
      {entityAct.error ? <ErrorNotice error={entityAct.error} locale={locale} /> : null}
      {entityId ? (
        <>
          <p className="notice notice-info">{L('主体编号（请保存，之后无法从列表查到）', 'Entity id (keep it; there is no list to find it again)')}: <code>{entityId}</code></p>
          {merchants && merchants.length > 0 ? <p className="help-text">{L('主体下的商户', 'Merchants under it')}: {merchants.map((m) => m.displayName).join('、')}</p> : null}
          {entity ? (
            <p className="help-text">
              {entity.legalName} · {L('信用代码', 'Code')} {entity.usccPresent ? L('已填', 'set') : L('未填', 'missing')} · {L('营业执照', 'Licence')} {entity.businessLicenseAssetId ? L('已传', 'uploaded') : L('未传', 'missing')}
              {entity.contactPhone ? ` · ${entity.contactPhone}` : ''}
            </p>
          ) : null}
          <div className="step">{L('2. 主体资料（只提交填写的项）', '2. Entity details (only filled fields are sent)')}</div>
          <div className="field-row">
            {field('uscc', '统一社会信用代码', 'Unified social credit code', 18)}
            {field('legalRepresentativeName', '法定代表人', 'Legal representative', 80)}
          </div>
          <div className="field-row">
            {field('contactPhone', '联系手机号', 'Contact mobile', 20)}
            {field('bankAccountName', '对公账户户名', 'Bank account holder', 80)}
          </div>
          <label className="field">
            <span>{L('营业执照照片（JPG/PNG，10MB 内）', 'Business licence photo (JPG/PNG, up to 10 MB)')}</span>
            <input type="file" accept="image/jpeg,image/png,image/webp,image/heic" onChange={(e) => void pickFile(e.target.files?.[0])} />
          </label>
          <p className="help-text" aria-live="polite">{fileAct.busy ? L('正在上传…', 'Uploading…') : license ? L('已上传，保存后关联到主体。', 'Uploaded; save to attach it.') : ''}</p>
          {fileAct.error ? <ErrorNotice error={fileAct.error} locale={locale} /> : null}
          <button type="button" className="btn" disabled={patchAct.busy || bad || Object.keys(patchBody()).length === 0} onClick={() => void save()}>{L('保存主体资料', 'Save details')}</button>
          {patchAct.error ? <ErrorNotice error={patchAct.error} locale={locale} /> : null}
          <div className="step">{L('3. 开设商户', '3. Open a merchant')}</div>
          <div className="field-row">
            <label className="field">
              <span>{L('类型', 'Type')}</span>
              <select value={type} onChange={(e) => setType(e.target.value)}>
                {Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{L(v[0], v[1])}</option>)}
              </select>
            </label>
            <label className="field"><span>{L('商户名称', 'Merchant name')}</span><input value={displayName} maxLength={80} onChange={(e) => setDisplayName(e.target.value)} /></label>
          </div>
          {type !== 'venue' && type !== 'club' ? <p className="help-text">{L('本后台目前支持场馆和俱乐部。', 'This console can only operate venues and clubs for now.')}</p> : null}
          <button type="button" className="btn btn-primary" disabled={!displayName.trim()} onClick={() => { tenantAct.clear(); setConfirm(true); }}>{L('建立商户草稿', 'Create draft')}</button>
        </>
      ) : null}
      <p aria-live="polite" className="help-text">{note}</p>
      <ConfirmDialog locale={locale} open={confirm} title={L('建立商户草稿？', 'Create the draft?')} confirmLabel={L('确认建立', 'Create')} busy={tenantAct.busy} error={tenantAct.error} onConfirm={() => void createTenant()} onClose={() => setConfirm(false)}>
        <p>{displayName} · {L(TYPES[type]![0], TYPES[type]![1])}</p>
        <p className="help-text">{L('草稿建立后无法在后台删除。', 'A draft cannot be deleted from this console.')}</p>
      </ConfirmDialog>
    </section>
  );
}
