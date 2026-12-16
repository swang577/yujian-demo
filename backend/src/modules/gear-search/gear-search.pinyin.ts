import { pinyin } from 'pinyin-pro';

const TOKEN = /\p{Script=Han}+|[A-Za-z0-9]+/gu;
const HAN = /^\p{Script=Han}+$/u;

export interface GearReading {
  pinyin: string;
  initials: string;
}

export function gearReading(parts: readonly string[]): GearReading {
  const pinyinParts: string[] = [];
  const initialParts: string[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    const reading = readText(part);
    if (!reading.pinyin || seen.has(reading.pinyin)) continue;
    seen.add(reading.pinyin);
    pinyinParts.push(reading.pinyin);
    initialParts.push(reading.initials);
  }
  return { pinyin: pinyinParts.join(''), initials: initialParts.join('') };
}

function readText(text: string): GearReading {
  const pinyinParts: string[] = [];
  const initialParts: string[] = [];
  for (const token of text.match(TOKEN) ?? []) {
    if (HAN.test(token)) {
      const han = hanReading(token);
      if (!han.pinyin) continue;
      pinyinParts.push(han.pinyin);
      initialParts.push(han.initials);
      continue;
    }
    const latin = token.toLowerCase();
    pinyinParts.push(latin);
    initialParts.push(latin.charAt(0));
  }
  return { pinyin: pinyinParts.join(''), initials: initialParts.join('') };
}

function hanReading(token: string): GearReading {
  let syllables: string[] = [];
  try {
    const result = pinyin(token, { toneType: 'none', type: 'array', v: true });
    const list = Array.isArray(result) ? result : [result];
    syllables = list.map((item) => item.toLowerCase().replace(/[^a-z]/g, '')).filter((item) => item.length > 0);
  } catch {
    syllables = [];
  }
  return {
    pinyin: syllables.join(''),
    initials: syllables.map((item) => item.charAt(0)).join(''),
  };
}
