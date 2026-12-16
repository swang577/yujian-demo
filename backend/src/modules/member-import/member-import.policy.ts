import { ageYears } from '../../core/profiles/age';

export const MAX_IMPORT_ROWS = 1000;

export const COLUMNS = [
  { key: 'phone', header: '手机号', note: '必填。账户手机号；孩子填家长手机号。仅支持中国大陆号码。' },
  { key: 'name', header: '姓名', note: '必填。上课学员的姓名。' },
  { key: 'member_type', header: '成员类型', note: '必填。本人 或 子女。' },
  { key: 'birth_date', header: '出生日期', note: '必填。格式 2016-03-05。' },
  { key: 'guardian_consent', header: '监护人书面同意', note: '14 岁以下子女必须填 是：场馆确认已取得家长书面同意。家长仍需在应用内确认后才能约课。' },
  { key: 'guardian_name', header: '家长姓名', note: '选填。' },
  { key: 'package_name', header: '课包名称', note: '选填。必须与本场馆在售课包名称完全一致。' },
  { key: 'remaining_sessions', header: '剩余课时', note: '有课包时必填，1 到 1000。已用完的课包不要填。' },
  { key: 'expires_on', header: '有效期至', note: '有课包时必填，不能早于今天。' },
  { key: 'card_balance_yuan', header: '会员卡余额(元)', note: '选填。每个手机号只填一次。' },
  { key: 'record_id', header: '原记录编号', note: '选填。同一学员有两个相同课包时，用不同编号区分。' },
] as const;

export type ColumnKey = (typeof COLUMNS)[number]['key'];

export interface ImportRow {
  row: number;
  phone: string;
  name: string;
  who: 'self' | 'child';
  birthDate: string;
  guardianName: string | null;
  package: { name: string; sessions: number; expiresOn: string } | null;
  cardFen: number | null;
  recordId: string;
}

export interface RowError {
  row: number;
  column: ColumnKey | null;
  code: string;
  message: string;
}

export function parseRows(sheet: readonly (readonly string[])[], today: string): { rows: ImportRow[]; errors: RowError[] } | 'BAD_HEADER' {
  // Full-width brackets are what a Chinese keyboard types in "余额（元）".
  const plain = (cell: string) => cell.trim().toLowerCase().replace(/（/g, '(').replace(/）/g, ')');
  const header = (sheet[0] ?? []).map(plain);
  const positions = new Map<ColumnKey, number>();
  for (const column of COLUMNS) {
    const at = header.findIndex((cell) => cell === column.key || cell === plain(column.header));
    if (at >= 0) positions.set(column.key, at);
  }
  if (!['phone', 'name', 'member_type', 'birth_date'].every((key) => positions.has(key as ColumnKey))) return 'BAD_HEADER';

  const rows: ImportRow[] = [];
  const errors: RowError[] = [];
  // A column we do not read must stop the import: a misnamed balance column would otherwise vanish silently.
  const used = new Set(positions.values());
  const width = Math.max(...sheet.map((cells) => cells.length), 0);
  for (let at = 0; at < width; at += 1) {
    if (used.has(at)) continue;
    const title = header[at] ?? '';
    if (!title && !sheet.slice(1).some((cells) => (cells[at] ?? '').trim() !== '')) continue;
    const label = title ? `“${(sheet[0]![at] ?? '').trim().slice(0, 40)}”` : `第 ${at + 1} 列（没有列名）`;
    errors.push({ row: 1, column: null, code: 'UNKNOWN_COLUMN', message: `无法识别的列 ${label}，请使用模板中的列名，或删除该列` });
  }
  const cardRows = new Map<string, number>();
  const packageRows = new Map<string, number>();
  const memberKinds = new Map<string, number>();
  sheet.slice(1).forEach((cells, index) => {
    const row = index + 2;
    const read = (key: ColumnKey): string => {
      const at = positions.get(key);
      // Exported CSV cells carry an apostrophe in front of formula characters.
      return (at === undefined ? '' : (cells[at] ?? '')).trim().replace(/^'/, '');
    };
    if (cells.every((cell) => cell.trim() === '')) return;
    const failed: RowError[] = [];
    const fail = (column: ColumnKey, code: string, message: string) => failed.push({ row, column, code, message });

    const phone = normalizePhone(read('phone'));
    if (!phone) fail('phone', 'PHONE_INVALID', '手机号无效');
    const name = read('name');
    if (!name || name.length > 40) fail('name', 'NAME_INVALID', '姓名需为 1 到 40 个字');
    const type = read('member_type').toLowerCase();
    const who = ['本人', 'self'].includes(type) ? 'self' : ['子女', '孩子', 'child'].includes(type) ? 'child' : null;
    if (!who) fail('member_type', 'MEMBER_TYPE_INVALID', '成员类型请填 本人 或 子女');
    const birthDate = parseDate(read('birth_date'));
    const age = birthDate && birthDate <= today ? ageYears(birthDate) : null;
    if (!birthDate || age === null || age > 100) fail('birth_date', 'BIRTH_DATE_INVALID', '出生日期无效');
    else if (who === 'self' && age < 14) fail('member_type', 'CHILD_MUST_BE_CHILD', '14 岁以下请按 子女 导入，手机号填家长的');
    else if (who === 'child' && age >= 18) fail('member_type', 'ADULT_AS_CHILD', '成年人请按 本人 导入');
    else if (who === 'child' && age < 14 && !['是', 'yes', 'y', 'true'].includes(read('guardian_consent').toLowerCase())) {
      fail('guardian_consent', 'GUARDIAN_CONSENT_REQUIRED', '14 岁以下需确认已取得监护人书面同意');
    }
    const guardianName = read('guardian_name');
    if (guardianName.length > 40) fail('guardian_name', 'NAME_INVALID', '家长姓名过长');

    const packageName = read('package_name');
    const sessionsText = read('remaining_sessions');
    const expiresText = read('expires_on');
    let pkg: ImportRow['package'] = null;
    if (packageName || sessionsText || expiresText) {
      const sessions = Number(sessionsText);
      const expiresOn = parseDate(expiresText);
      if (!packageName) fail('package_name', 'PACKAGE_REQUIRED', '请填写课包名称');
      if (!sessionsText || !Number.isInteger(sessions) || sessions < 1 || sessions > 1000) {
        fail('remaining_sessions', 'SESSIONS_INVALID', '剩余课时需为 1 到 1000 的整数');
      }
      if (!expiresOn || expiresOn < today || expiresOn > '2099-12-31') fail('expires_on', 'EXPIRY_INVALID', '有效期无效或已过期');
      else if (packageName) pkg = { name: packageName, sessions, expiresOn };
    }

    const cardText = read('card_balance_yuan');
    const cardFen = cardText ? yuanToFen(cardText) : 0;
    if (cardFen === null) fail('card_balance_yuan', 'BALANCE_INVALID', '余额需为 0 到 100000 元，最多两位小数');
    const recordId = read('record_id');
    if (recordId.length > 64) fail('record_id', 'RECORD_ID_INVALID', '原记录编号过长');

    if (failed.length === 0 && phone && who && birthDate) {
      if (cardFen) {
        const first = cardRows.get(phone);
        if (first) fail('card_balance_yuan', 'CARD_REPEATED', `该手机号的会员卡余额已在第 ${first} 行填写`);
        else cardRows.set(phone, row);
      }
      if (pkg) {
        const key = JSON.stringify([phone, who, name.toLowerCase(), pkg.name, recordId]);
        const first = packageRows.get(key);
        if (first) fail('package_name', 'PACKAGE_REPEATED', `与第 ${first} 行重复`);
        else packageRows.set(key, row);
      }
      if (who === 'self') {
        const key = JSON.stringify([phone, name.toLowerCase(), birthDate]);
        const other = memberKinds.get(phone);
        if (other !== undefined && other !== hashKey(key)) fail('name', 'SELF_CONFLICT', '同一手机号只能有一个本人');
        else memberKinds.set(phone, hashKey(key));
      }
    }
    if (failed.length > 0 || !phone || !who || !birthDate || cardFen === null) {
      errors.push(...failed);
      return;
    }
    rows.push({ row, phone, name, who, birthDate, guardianName: guardianName || null, package: pkg, cardFen: cardFen || null, recordId });
  });
  return { rows, errors };
}

export function normalizePhone(value: string): string | null {
  let text = value.replace(/[\s\-()]/g, '');
  // A number cell can come back in scientific notation.
  if (/^\d(\.\d+)?e\+?\d+$/i.test(text)) text = String(Number(text));
  const digits = /^(?:\+?86)?(1\d{10})$/.exec(text)?.[1];
  return digits ? `+86${digits}` : null;
}

/** `2016-03-05`, `2016/3/5`, or the day number Excel stores for a date cell. */
export function parseDate(value: string): string | null {
  const parts = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(value);
  if (parts) {
    const [, year, month, day] = parts.map(Number) as [number, number, number, number];
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : null;
  }
  if (!/^\d{4,5}(\.0+)?$/.test(value)) return null;
  const serial = Number(value);
  if (serial < 1000 || serial > 80_000) return null;
  return new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000).toISOString().slice(0, 10);
}

export function yuanToFen(value: string): number | null {
  const amount = Number(value.replace(/[,￥¥\s]/g, ''));
  if (!Number.isFinite(amount) || amount < 0 || amount > 100_000) return null;
  const fen = Math.round(amount * 100);
  return Math.abs(amount * 100 - fen) < 1e-6 ? fen : null;
}

function hashKey(text: string): number {
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return hash;
}
