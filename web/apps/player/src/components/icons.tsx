import type { ReactNode, SVGProps } from 'react';

/** Inline SVG icons: 24 px grid, one 1.75 px stroke weight, currentColor. No icon font, no remote assets. */
type IconProps = Omit<SVGProps<SVGSVGElement>, 'children'> & { size?: number };

function Svg({ size = 24, children, ...rest }: IconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

export const IconHome = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3.5 11 12 4l8.5 7" />
    <path d="M5.5 9.8V20h13V9.8" />
    <path d="M10 20v-5.5h4V20" />
  </Svg>
);
export const IconSports = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 3.5v17M3.5 12h17" />
    <path d="M6 6.2c3 2.4 3 9.2 0 11.6M18 6.2c-3 2.4-3 9.2 0 11.6" />
  </Svg>
);
export const IconOrders = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6 3.5h12v17l-3-2-3 2-3-2-3 2z" />
    <path d="M9 8.5h6M9 12h6" />
  </Svg>
);
export const IconCommunity = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="9" cy="8.5" r="3" />
    <path d="M3.5 19c.4-3 2.6-4.8 5.5-4.8s5.1 1.8 5.5 4.8" />
    <path d="M15.5 6.2a3 3 0 0 1 0 5.6M17 14.5c2 .5 3.2 2 3.5 4.5" />
  </Svg>
);
export const IconUser = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="8.5" r="3.6" />
    <path d="M4.5 20c.5-3.9 3.3-6 7.5-6s7 2.1 7.5 6" />
  </Svg>
);
export const IconSearch = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="10.5" cy="10.5" r="6" />
    <path d="m15 15 5 5" />
  </Svg>
);
export const IconCourt = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3.5" y="5" width="17" height="14" rx="1" />
    <path d="M12 5v14M3.5 12h5M15.5 12h5M8.5 8.5v7M15.5 8.5v7" />
  </Svg>
);
export const IconClass = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3.5 6.5 12 3l8.5 3.5L12 10z" />
    <path d="M7 9v5c1.4 1.4 3.2 2 5 2s3.6-.6 5-2V9" />
    <path d="M20.5 6.5V13" />
  </Svg>
);
export const IconGear = (p: IconProps) => (
  <Svg {...p}>
    <path d="M7.5 3.5h9l-1.2 3.2h-6.6z" />
    <path d="M8.7 6.7 6 20.5h12L15.3 6.7" />
    <path d="M9.4 12h5.2" />
  </Svg>
);
export const IconAdvisor = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 5.5h16v10H12l-4.5 3.5v-3.5H4z" />
    <path d="M8 9.5h8M8 12.5h5" />
  </Svg>
);
export const IconBell = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z" />
    <path d="M10 20.5a2 2 0 0 0 4 0" />
  </Svg>
);
export const IconCheck = (p: IconProps) => (
  <Svg {...p}>
    <path d="m4.5 12.5 5 5 10-11" />
  </Svg>
);
export const IconAlert = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 3.5 21.5 20h-19z" />
    <path d="M12 10v4.5M12 17.2v.2" />
  </Svg>
);
export const IconInfo = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 11v5M12 7.8v.2" />
  </Svg>
);
export const IconChevronRight = (p: IconProps) => (
  <Svg {...p}>
    <path d="m9.5 5 7 7-7 7" />
  </Svg>
);
export const IconChevronDown = (p: IconProps) => (
  <Svg {...p}>
    <path d="m5 9.5 7 7 7-7" />
  </Svg>
);
export const IconPlus = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 4.5v15M4.5 12h15" />
  </Svg>
);
export const IconClose = (p: IconProps) => (
  <Svg {...p}>
    <path d="m5.5 5.5 13 13M18.5 5.5l-13 13" />
  </Svg>
);
export const IconGlobe = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M3.5 12h17M12 3.5c3 3 3 14 0 17M12 3.5c-3 3-3 14 0 17" />
  </Svg>
);
export const IconShield = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 3.5 19.5 6v5.5c0 4.4-3.1 7.6-7.5 9-4.4-1.4-7.5-4.6-7.5-9V6z" />
    <path d="m8.8 12 2.4 2.4 4-4.6" />
  </Svg>
);
export const IconDevice = (p: IconProps) => (
  <Svg {...p}>
    <rect x="7" y="3" width="10" height="18" rx="2" />
    <path d="M11 18h2" />
  </Svg>
);
export const IconBrowser = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M3 9.5h18M6.5 7.2h.2M9 7.2h.2" />
  </Svg>
);
export const IconLock = (p: IconProps) => (
  <Svg {...p}>
    <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
    <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
  </Svg>
);
export const IconLogout = (p: IconProps) => (
  <Svg {...p}>
    <path d="M14 4.5H6a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h8" />
    <path d="m16.5 8 4 4-4 4M20.5 12H10" />
  </Svg>
);
export const IconEdit = (p: IconProps) => (
  <Svg {...p}>
    <path d="m4.5 19.5 1-4.5L16 4.5l3.5 3.5L9 18.5z" />
    <path d="m14 6.5 3.5 3.5" />
  </Svg>
);
export const IconRuler = (p: IconProps) => (
  <Svg {...p}>
    <path d="m4 15.5 11.5-11.5 4.5 4.5L8.5 20z" />
    <path d="m8 11.5 2 2M11 8.5l1.5 1.5M5.8 13.7l1.2 1.2" />
  </Svg>
);
export const IconKey = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="8" cy="15" r="3.5" />
    <path d="m10.5 12.5 8-8M15.5 7.5l2 2M13.5 9.5l1.5 1.5" />
  </Svg>
);

/** Sport marks. Fencing: crossed blades. Badminton: shuttlecock. */
export const IconFencing = (p: IconProps) => (
  <Svg {...p}>
    <path d="m4 20 12.5-12.5M20 4 7.5 16.5" />
    <path d="M14 5.5 18.5 10M5.5 14 10 18.5" />
    <path d="M3.5 20.5 5 19M20.5 20.5 19 19" />
  </Svg>
);
export const IconBadminton = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9.5 14.5 5 19.5" />
    <circle cx="10.5" cy="13.5" r="2.6" />
    <path d="m12.5 11.5 6-6.5c.6-.7 1.6.1 1 1l-5 7" />
    <path d="M14 8.2l2.5 2.5M16.2 6l1.8 1.8" />
  </Svg>
);
const IconGenericSport = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M7.5 7.5c2.5 2 6.5 2 9 0M7.5 16.5c2.5-2 6.5-2 9 0" />
  </Svg>
);
const IconArchery = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="11" cy="13" r="7" />
    <circle cx="11" cy="13" r="3.2" />
    <path d="m11 13 8.5-8.5M17 4.5h2.5V7" />
  </Svg>
);
const IconGolf = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9 3.5v14M9 3.5l7 3-7 3" />
    <path d="M4 20.5c3-2.6 9-2.6 12 0" />
    <circle cx="17.5" cy="17" r="1.2" />
  </Svg>
);
const IconBall = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 3.5v17M3.5 12h17M6 6c3 3 3 9 0 12M18 6c-3 3-3 9 0 12" />
  </Svg>
);
const IconSoccer = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="m12 8.5 3 2.2-1.1 3.5h-3.8L9 10.7z" />
    <path d="M12 8.5V3.8M15 10.7l4.3-1.5M13.9 14.2l2.6 3.8M10.1 14.2 7.5 18M9 10.7 4.7 9.2" />
  </Svg>
);
const IconTennis = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M5 6.5c4 1.5 4 9.5 0 11M19 6.5c-4 1.5-4 9.5 0 11" />
  </Svg>
);
const IconShoe = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3.5 17.5v-5.5l5-1.5 2 2.5 4.5 1c2.5.5 5.5 1.5 5.5 3.5v2h-17z" />
    <path d="M3.5 17.5h17M10.5 13l2-1.5" />
  </Svg>
);
const IconSwim = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="16" cy="6.5" r="1.8" />
    <path d="m6 12 5.5-3 3 2 2 2.5" />
    <path d="M3.5 17c1.5 1.4 3 1.4 4.5 0s3-1.4 4.5 0 3 1.4 4.5 0c.6-.5 1.2-.9 3.5-1" />
  </Svg>
);
const IconSki = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="16" cy="5.5" r="1.8" />
    <path d="m14 9-3.5 3.5 3 3-1.5 4M10.5 12.5l-4-1.5M3.5 20.5l17-5" />
  </Svg>
);
const IconBoxing = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 4.5h6a4 4 0 0 1 4 4v3.5a3 3 0 0 1-3 3h-4l-3 3z" />
    <path d="M8 18h7v2.5H8z" />
  </Svg>
);
const IconClimb = (p: IconProps) => (
  <Svg {...p}>
    <path d="m3 20 6-11 3.5 6 2.5-4 6 9z" />
    <path d="m9 9 1.5 2.5" />
  </Svg>
);
const IconCycle = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="6" cy="16" r="3.5" />
    <circle cx="18" cy="16" r="3.5" />
    <path d="M6 16 9.5 8.5h5L18 16M9.5 8.5 12 16h6M8 6.5h3" />
  </Svg>
);

const SPORT_ICONS: Record<string, (p: IconProps) => ReactNode> = {
  weapon: IconFencing,
  badminton: IconBadminton,
  archery: IconArchery,
  golf: IconGolf,
  basketball: IconBall,
  soccer: IconSoccer,
  tennis: IconTennis,
  shoe: IconShoe,
  swimming: IconSwim,
  ski: IconSki,
  boxing: IconBoxing,
  climbing: IconClimb,
  cycling: IconCycle,
};

/** Unknown icon keys fall back to a generic ball mark so a new sport never breaks the page. */
export function SportIcon({ iconKey, ...rest }: IconProps & { iconKey: string }) {
  const Icon = SPORT_ICONS[iconKey] ?? IconGenericSport;
  return <>{Icon(rest)}</>;
}

export const IconCup = (p: IconProps) => (
  <Svg {...p}><path d="M6 3h12v5a6 6 0 0 1-12 0zM6 5H2v1a6 6 0 0 0 5 6m11-7h4v1a6 6 0 0 1-5 6m-5 2v5m-5 2h10l-2-2H9z" /></Svg>
);
export const IconPin = (p: IconProps) => (
  <Svg {...p}><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="2.8"/></Svg>
);
export const IconCalendar = (p: IconProps) => (
  <Svg {...p}><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18M7 14h3m3 0h3m-9 3h3"/></Svg>
);
export const IconGrid = (p: IconProps) => (
  <Svg {...p}>{[3,14].flatMap(x => [3,14].map(y => <rect key={x*24+y} x={x} y={y} width="7" height="7" rx="1.5"/>))}</Svg>
);
