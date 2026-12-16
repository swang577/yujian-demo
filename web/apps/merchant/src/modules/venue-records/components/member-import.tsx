'use client';

import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ErrorNotice } from '@/components/error-notice';
import { describeError } from '@/lib/errors';
import type { Locale } from '@/lib/i18n';
import { pick } from '@/lib/labels';
import { formatFen } from '@/lib/money';
import { useAction } from '@/lib/use-action';
import { recordsApi, type ImportResult } from '../lib/api';

export const MAX_BYTES = 700 * 1024;

/** Row problems by code; the backend's own message is never shown. */
const ROW_ERRORS: Record<string, [string, string]> = {
  PHONE_INVALID: ['手机号无效', 'Invalid phone number'],
  NAME_INVALID: ['姓名无效', 'Invalid name'],
  MEMBER_TYPE_INVALID: ['成员类型应为 本人 或 子女', 'Member type must be self or child'],
  BIRTH_DATE_INVALID: ['出生日期无效', 'Invalid birth date'],
  CHILD_MUST_BE_CHILD: ['未成年人应填为子女', 'A minor must be a child member'],
  ADULT_AS_CHILD: ['成年人不能填为子女', 'An adult cannot be a child member'],
  GUARDIAN_CONSENT_REQUIRED: ['14 岁以下需填写监护人已书面同意', 'Under 14 needs guardian consent = yes'],
  GUARDIAN_REQUIRED: ['缺少监护人姓名', 'Guardian name is missing'],
  MEMBER_MISMATCH: ['账户里已有成员，但姓名或出生日期不一致', 'Name or birth date does not match the existing member'],
  PACKAGE_UNKNOWN: ['没有这个在售课包名称', 'No package on sale with this name'],
  PACKAGE_REQUIRED: ['填了次数或到期日但缺课包名称', 'Package name is missing'],
  SESSIONS_INVALID: ['剩余课时无效', 'Invalid remaining sessions'],
  EXPIRY_INVALID: ['到期日无效', 'Invalid expiry date'],
  BALANCE_INVALID: ['储值余额无效', 'Invalid card balance'],
  RECORD_ID_INVALID: ['记录编号无效', 'Invalid record id'],
  PACKAGE_REPEATED: ['文件内课包重复', 'The package repeats within the file'],
  CARD_REPEATED: ['文件内同一账户储值重复', 'The card balance repeats within the file'],
  PACKAGE_ALREADY_IMPORTED: ['此课包已导入过且数值不同，请用人工调整', 'Already imported with other values; adjust it by hand'],
  CARD_ALREADY_IMPORTED: ['此账户储值已导入过且金额不同，请用人工调整', 'Card already imported with another amount; adjust it by hand'],
  HOUSEHOLD_MEMBER_LIMIT: ['家庭成员已满', 'The household is full'],
};

type Picked = { name: string; format: 'xlsx' | 'csv'; base64: string };

async function toBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function MemberImport({ locale, api = recordsApi }: { locale: Locale; api?: Pick<typeof recordsApi, 'importMembers' | 'download'> }) {
  const L = pick(locale);
  const [file, setFile] = useState<Picked | null>(null);
  const [problem, setProblem] = useState('');
  const [result, setResult] = useState<ImportResult | null>(null);
  const [confirm, setConfirm] = useState(false);
  const act = useAction();
  const template = useAction();

  async function choose(input: File | undefined) {
    setResult(null);
    setFile(null);
    setProblem('');
    act.clear();
    if (!input) return;
    const format = /\.xlsx$/i.test(input.name) ? 'xlsx' : /\.csv$/i.test(input.name) ? 'csv' : null;
    if (!format) return setProblem(L('只支持 .xlsx 或 .csv 文件。', 'Only .xlsx or .csv files.'));
    if (input.size > MAX_BYTES) return setProblem(L('文件超过 700KB，请分批导入。', 'The file is over 700 KB; split it.'));
    setFile({ name: input.name, format, base64: await toBase64(input) });
  }

  async function run(dryRun: boolean) {
    if (!file) return;
    const res = await act.run(`${dryRun}|${file.format}|${file.base64}`, (key) => api.importMembers({ fileBase64: file.base64, format: file.format, dryRun }, key));
    if (res) {
      setResult(res.value);
      setConfirm(false);
    }
  }

  const s = result?.summary;
  const clean = result !== null && !result.committed && result.errors.length === 0 && result.summary.rows > 0;

  return (
    <section className="panel" aria-labelledby="im-h">
      <h2 id="im-h">{L('导入老学员', 'Import existing members')}</h2>
      <p className="sub">{L('下载模板填写，先检查再导入。任何一行有错，整份都不会写入。不会发送短信。', 'Fill the template, check it, then import. One bad row means nothing is written. No SMS is sent.')}</p>
      <div className="actions">
        <button type="button" className="btn" onClick={() => void template.run('xlsx', () => api.download('member-import/template?format=xlsx', 'members-template.xlsx'))}>{L('下载模板 (Excel)', 'Template (Excel)')}</button>
        <button type="button" className="btn" onClick={() => void template.run('csv', () => api.download('member-import/template?format=csv', 'members-template.csv'))}>{L('下载模板 (CSV)', 'Template (CSV)')}</button>
      </div>
      {template.error ? <ErrorNotice error={template.error} locale={locale} /> : null}
      <label className="field" style={{ marginTop: 10 }}><span>{L('选择填好的文件', 'Choose the filled file')}</span><input type="file" accept=".xlsx,.csv" onChange={(e) => void choose(e.target.files?.[0])} /></label>
      {problem ? <p className="notice notice-err" role="alert">{problem}</p> : null}
      <button type="button" className="btn btn-primary" disabled={!file || act.busy} onClick={() => void run(true)}>{L('检查文件', 'Check the file')}</button>
      {act.error && !confirm ? <ErrorNotice error={act.error} locale={locale} /> : null}
      <div aria-live="polite">
        {s ? (
          <p className={`notice ${result!.errors.length ? 'notice-err' : result!.committed ? 'notice-ok' : 'notice-info'}`}>
            {result!.committed ? L('导入完成。', 'Imported. ') : result!.errors.length ? L(`${s.errorRows} 行有问题，没有写入任何数据。`, `${s.errorRows} row(s) have problems; nothing was written. `) : L('检查通过，尚未写入。', 'Check passed; nothing written yet. ')}
            {L(` 共 ${s.rows} 行：新账户 ${s.accountsCreated}，新成员 ${s.membersCreated}，课包 ${s.packagesCreated}（${s.sessionsAdded} 课时），储值 ${s.cardsCreated}（${formatFen(s.cardFenAdded)}），已导入过 ${s.packagesUnchanged + s.cardsUnchanged}。`,
              ` ${s.rows} rows: ${s.accountsCreated} new accounts, ${s.membersCreated} new members, ${s.packagesCreated} packages (${s.sessionsAdded} sessions), ${s.cardsCreated} cards (${formatFen(s.cardFenAdded)}), ${s.packagesUnchanged + s.cardsUnchanged} already imported.`)}
          </p>
        ) : null}
      </div>
      {result && result.errors.length > 0 ? (
        <div className="sheet table-scroll">
          <table className="stack">
            <thead><tr><th>{L('行', 'Row')}</th><th>{L('列', 'Column')}</th><th>{L('问题', 'Problem')}</th></tr></thead>
            <tbody>
              {result.errors.map((e, i) => (
                <tr key={i}>
                  <td className="num" data-label={L('行', 'Row')}>{e.row}</td>
                  <td data-label={L('列', 'Column')}>{e.column ?? '—'}</td>
                  <td data-label={L('问题', 'Problem')}>{ROW_ERRORS[e.code] ? L(...ROW_ERRORS[e.code]!) : describeError(e.code, locale).message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {clean ? <button type="button" className="btn btn-primary" onClick={() => setConfirm(true)}>{L('确认导入', 'Import now')}</button> : null}
      <ConfirmDialog locale={locale} open={confirm} title={L('确认导入？', 'Import these rows?')} confirmLabel={L('确认导入', 'Import')} busy={act.busy} error={act.error} onConfirm={() => void run(false)} onClose={() => setConfirm(false)}>
        <p className="notice notice-warn">{L('会创建账户、成员、课时和储值余额，不能一键撤销；写错需逐个人工调整。14 岁以下的"监护人同意"表示本馆持有书面同意。', 'Creates accounts, members, sessions and balances. There is no bulk undo. Consent marked for under-14s states that the venue holds it in writing.')}</p>
      </ConfirmDialog>
    </section>
  );
}
