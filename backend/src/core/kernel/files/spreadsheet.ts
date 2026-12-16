import { inflateRawSync } from 'node:zlib';
import { zipStored } from '../../consent/zip';

export type CellValue = string | number | null;

export interface Sheet {
  name: string;
  rows: readonly (readonly CellValue[])[];
}

export class SpreadsheetError extends Error {}

const MAX_ENTRY_BYTES = 8 * 1024 * 1024;
const MAX_ROWS = 5000;
const MAX_COLUMNS = 60;
const MAX_CELL_CHARS = 2000;

/** Text a spreadsheet program could run as a formula gets a leading apostrophe. */
export function csvSafeText(value: string): string {
  return /^[\s]*[=+\-@＝＋－＠]|^[\t\r\n]/.test(value) ? `'${value}` : value;
}

export function toCsv(rows: readonly (readonly CellValue[])[]): string {
  const lines = rows.map((row) =>
    row
      .map((cell) => {
        if (cell === null) return '';
        if (typeof cell === 'number') return String(cell);
        const text = csvSafeText(cell);
        return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
      })
      .join(','),
  );
  return `\uFEFF${lines.join('\n')}\n`;
}

export function parseCsv(bytes: Buffer): string[][] {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // Excel on Chinese Windows saves CSV as GBK.
    text = new TextDecoder('gb18030').decode(bytes);
  }
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      if (rows.length > MAX_ROWS) throw new SpreadsheetError('too many rows');
      row = [];
      cell = '';
    } else cell += char;
  }
  if (quoted) throw new SpreadsheetError('unterminated quote');
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export function toXlsx(sheets: readonly Sheet[]): Buffer {
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const files: { name: string; data: string }[] = [
    {
      name: '[Content_Types].xml',
      data: `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets
        .map(
          (_, i) =>
            `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
        )
        .join('')}</Types>`,
    },
    {
      name: '_rels/.rels',
      data: `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: 'xl/workbook.xml',
      data: `${head}<workbook xmlns="${main}" xmlns:r="${rel}"><sheets>${sheets
        .map((sheet, i) => `<sheet name="${escapeXml(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
        .join('')}</sheets></workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
        .map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
        .join('')}</Relationships>`,
    },
    ...sheets.map((sheet, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      data: `${head}<worksheet xmlns="${main}"><sheetData>${sheet.rows
        .map((row, r) => `<row r="${r + 1}">${row.map((cell, c) => xmlCell(cell, `${columnName(c)}${r + 1}`)).join('')}</row>`)
        .join('')}</sheetData></worksheet>`,
    })),
  ];
  return zipStored(files.map((file) => ({ name: file.name, data: Buffer.from(file.data, 'utf8') })));
}

/** First worksheet only. Dates and numbers come back as their stored text; the caller knows the column types. */
export function parseXlsx(bytes: Buffer): string[][] {
  const entries = zipEntries(bytes);
  const read = (name: string): string | null => {
    const entry = entries.get(name);
    if (!entry) return null;
    if (entry.method === 0) return entry.data.toString('utf8');
    if (entry.method !== 8) throw new SpreadsheetError('unsupported compression');
    try {
      return inflateRawSync(entry.data, { maxOutputLength: MAX_ENTRY_BYTES }).toString('utf8');
    } catch {
      throw new SpreadsheetError('unreadable or oversized entry');
    }
  };
  const sheet = read(firstSheetPath(read('xl/workbook.xml'), read('xl/_rels/workbook.xml.rels')));
  if (sheet === null) throw new SpreadsheetError('no worksheet');
  const shared = sharedStrings(read('xl/sharedStrings.xml') ?? '');

  const rows: string[][] = [];
  let rowIndex = -1;
  let column = -1;
  let type = '';
  let value = '';
  let capture = false;
  for (const token of xmlTokens(sheet)) {
    if (token.text !== undefined) {
      if (capture) value += token.text;
      continue;
    }
    if (token.name === 'row' && !token.closing) {
      const r = Number(attribute(token.attributes, 'r'));
      rowIndex = Number.isInteger(r) && r > 0 ? r - 1 : rowIndex + 1;
      if (rowIndex >= MAX_ROWS) throw new SpreadsheetError('too many rows');
      column = -1;
    } else if (token.name === 'c' && !token.closing) {
      const reference = attribute(token.attributes, 'r');
      column = reference ? columnIndex(reference) : column + 1;
      if (column >= MAX_COLUMNS) throw new SpreadsheetError('too many columns');
      type = attribute(token.attributes, 't');
      value = '';
    } else if (token.name === 'v' || token.name === 't') {
      capture = !token.closing && !token.selfClosing;
    } else if (token.name === 'c' && token.closing) {
      const text = type === 's' ? (shared[Number(value)] ?? '') : value;
      // One long shared string can be referenced by every cell; callers copy cells, so length is capped.
      if (text.length > MAX_CELL_CHARS) throw new SpreadsheetError('cell too long');
      if (text === '' || rowIndex < 0 || column < 0) continue;
      while (rows.length <= rowIndex) rows.push([]);
      const row = rows[rowIndex]!;
      while (row.length <= column) row.push('');
      row[column] = text;
    }
  }
  return rows;
}

interface XmlToken {
  name?: string;
  closing?: boolean;
  selfClosing?: boolean;
  attributes: string;
  text?: string;
}

function* xmlTokens(xml: string): Generator<XmlToken> {
  let at = 0;
  while (at < xml.length) {
    const open = xml.indexOf('<', at);
    if (open < 0) return;
    if (open > at) yield { attributes: '', text: decodeXml(xml.slice(at, open)) };
    const close = xml.indexOf('>', open);
    if (close < 0) return;
    const body = xml.slice(open + 1, close);
    at = close + 1;
    const match = /^(\/?)(?:[A-Za-z0-9_]+:)?([A-Za-z]+)/.exec(body);
    if (!match) continue;
    yield { name: match[2], closing: match[1] === '/', selfClosing: body.endsWith('/'), attributes: body.slice(match[0].length) };
  }
}

function sharedStrings(xml: string): string[] {
  const strings: string[] = [];
  let current = '';
  let capture = false;
  let phonetic = false;
  for (const token of xmlTokens(xml)) {
    if (token.text !== undefined) {
      if (capture && !phonetic) current += token.text;
    } else if (token.name === 'rPh') phonetic = !token.closing && !token.selfClosing;
    else if (token.name === 't') capture = !token.closing && !token.selfClosing;
    else if (token.name === 'si' && !token.closing) {
      current = '';
      if (token.selfClosing) strings.push('');
    } else if (token.name === 'si') strings.push(current);
  }
  return strings;
}

function firstSheetPath(workbook: string | null, rels: string | null): string {
  // Walked as tokens: a pattern spanning the whole part backtracks badly on a hostile file.
  let id = '';
  for (const token of xmlTokens(workbook ?? '')) {
    if (token.name === 'sheet' && !token.closing) {
      id = attribute(token.attributes, 'r:id');
      break;
    }
  }
  if (id && rels) {
    for (const token of xmlTokens(rels)) {
      if (token.name === 'Relationship' && attribute(token.attributes, 'Id') === id) {
        const target = attribute(token.attributes, 'Target').replace(/^\//, '');
        return target.startsWith('xl/') ? target : `xl/${target}`;
      }
    }
  }
  return 'xl/worksheets/sheet1.xml';
}

/** Reads the central directory, so archives written with data descriptors work. */
function zipEntries(bytes: Buffer): Map<string, { method: number; data: Buffer }> {
  let end = bytes.length - 22;
  while (end >= 0 && bytes.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < 0) throw new SpreadsheetError('not an xlsx file');
  const count = bytes.readUInt16LE(end + 10);
  let offset = bytes.readUInt32LE(end + 16);
  const entries = new Map<string, { method: number; data: Buffer }>();
  try {
    for (let i = 0; i < count; i += 1) {
      if (bytes.readUInt32LE(offset) !== 0x02014b50) throw new SpreadsheetError('broken archive');
      const method = bytes.readUInt16LE(offset + 10);
      const size = bytes.readUInt32LE(offset + 20);
      const nameLength = bytes.readUInt16LE(offset + 28);
      const skip = bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32);
      const local = bytes.readUInt32LE(offset + 42);
      const name = bytes.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');
      const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
      entries.set(name, { method, data: bytes.subarray(start, start + size) });
      offset += 46 + nameLength + skip;
    }
  } catch (error) {
    if (error instanceof SpreadsheetError) throw error;
    throw new SpreadsheetError('broken archive');
  }
  return entries;
}

function attribute(attributes: string, name: string): string {
  const match = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attributes);
  return match ? decodeXml(match[1]!) : '';
}

function decodeXml(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-z]+);/g, (whole, entity: string) => {
    if (entity.startsWith('#')) {
      const code = entity[1] === 'x' ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10);
      return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[entity] ?? whole;
  });
}

function escapeXml(text: string): string {
  return text
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function xmlCell(value: CellValue, reference: string): string {
  if (value === null || value === '') return '';
  if (typeof value === 'number') return `<c r="${reference}"><v>${value}</v></c>`;
  return `<c r="${reference}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
}

function columnName(index: number): string {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

function columnIndex(reference: string): number {
  let index = 0;
  for (const char of reference) {
    const code = char.charCodeAt(0);
    if (code < 65 || code > 90) break;
    index = index * 26 + (code - 64);
  }
  return index - 1;
}
