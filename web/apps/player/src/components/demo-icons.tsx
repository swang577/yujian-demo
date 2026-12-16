/** Icon paths copied from the demo artifact (32x32 line icons, and the 24x24 tab bar set). */
const ART = {
  mask: '<circle cx="16" cy="15" r="10"/><path d="M10 12h12M10 16h12M10 20h12M13 8v14M19 8v14"/><path d="M9 25q7 5 14 0"/>',
  kid: '<circle cx="16" cy="8" r="4"/><path d="M9 28v-9a7 7 0 0 1 14 0v9"/>',
  adult: '<circle cx="16" cy="7" r="4"/><path d="M8 28V18a8 8 0 0 1 16 0v10"/>',
  trophy: '<path d="M10 5h12v6a6 6 0 0 1-12 0zM10 8H5q0 6 6 6M22 8h5q0 6-6 6M16 17v5M11 27h10M13 22h6"/>',
  swap: '<path d="M6 11h18l-5-5M26 21H8l5 5"/>',
  shield: '<path d="M16 4l10 4v7c0 7-5 11-10 13C11 26 6 22 6 15V8z"/><path d="M11 16l4 4 6-7"/>',
  check: '<path d="M6 17l6 6 14-14"/>',
  badminton: '<path d="M10 21L6 7l10 4 10-4-4 14z"/><circle cx="16" cy="25" r="3"/>',
  bag: '<path d="M4 11h24v14H4zM11 11V7h10v4M4 17h24"/>',
  grid: '<rect x="5" y="5" width="9" height="9" rx="2"/><rect x="18" y="5" width="9" height="9" rx="2"/><rect x="5" y="18" width="9" height="9" rx="2"/><rect x="18" y="18" width="9" height="9" rx="2"/>',
} as const;

const TAB = {
  home: '<path d="M4 11l8-7 8 7v9H4z"/><path d="M10 20v-5h4v5"/>',
  sports: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3v18"/>',
  orders: '<path d="M3 4h3l2 12h11l2-8H7"/><circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/>',
  community: '<path d="M4 5h16v11H9l-5 4z"/>',
  me: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  map: '<circle cx="12" cy="5" r="2.5"/><path d="M12 8v7M8 11h8M9 22l3-7 3 7"/>',
  support: '<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="13" width="4" height="6" rx="2"/><rect x="17" y="13" width="4" height="6" rx="2"/>',
  spark: '<path d="M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z"/>',
} as const;

export type ArtName = keyof typeof ART | 'map';
export type TabIconName = keyof typeof TAB;

// The markup is a fixed constant above, so it is built from React elements rather than injected HTML.
function shapes(markup: string) {
  return [...markup.matchAll(/<(path|circle|rect)\s([^>]*?)\/>/g)].map(([, tag, attrs], i) => {
    const Tag = tag as 'path' | 'circle' | 'rect';
    const props = Object.fromEntries([...(attrs ?? '').matchAll(/([a-z]+)="([^"]*)"/g)].map(([, k, v]) => [k, v]));
    return <Tag key={i} {...props} />;
  });
}

/** 32px line art used by category tiles, the banner and quick cards. */
export function Art({ name, size }: { name: ArtName; size?: number }) {
  if (name === 'map') return <TabIcon name="map" size={size} />;
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {shapes(ART[name])}
    </svg>
  );
}

export function TabIcon({ name, size }: { name: TabIconName; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {shapes(TAB[name])}
    </svg>
  );
}
