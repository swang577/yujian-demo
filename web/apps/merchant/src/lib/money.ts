/** Money is integer fen everywhere. Prices that are charged come from the server, never from here. */
export function formatFen(fen: number): string {
  return `¥${(fen / 100).toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`;
}

/** Parse a yuan string with at most 2 decimals into integer fen using string maths (no float multiplication). */
export function parseYuanToFen(input: string): number | null {
  const s = input.trim();
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0');
}

export function fenToYuanString(fen: number): string {
  const whole = Math.floor(fen / 100);
  const frac = fen % 100;
  return frac === 0 ? String(whole) : `${whole}.${String(frac).padStart(2, '0').replace(/0$/, '')}`;
}

/** Multiplier with at most 4 decimals, > 0 and <= 10. */
export function parseMultiplier(input: string): number | null {
  const s = input.trim();
  if (!/^\d{1,2}(?:\.\d{1,4})?$/.test(s)) return null;
  const n = Number(s);
  return n > 0 && n <= 10 ? n : null;
}
