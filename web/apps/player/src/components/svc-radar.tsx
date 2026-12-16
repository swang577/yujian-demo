import type { RadarAxis } from '@/lib/svc-types';

const COLORS = ['#17324F', '#D23A2F', '#1E8A4C'];
const CX = 210;
const CY = 170;
const R = 120;

export function radarPoint(index: number, total: number, value: number): [number, number] {
  const angle = (Math.PI * 2 * index) / total - Math.PI / 2;
  const d = (R * value) / 100;
  return [Math.round((CX + d * Math.cos(angle)) * 10) / 10, Math.round((CY + d * Math.sin(angle)) * 10) / 10];
}

const poly = (values: number[]) => values.map((v, i) => radarPoint(i, values.length, v).join(',')).join(' ');

/** The demo's radar chart; `series` share the axes of the first one. */
export function SvcRadar({ series, label }: { series: Array<{ name: string; axes: RadarAxis[] }>; label: string }) {
  const axes = series[0]?.axes ?? [];
  if (axes.length < 3) return null;
  return (
    <svg className="radar" viewBox="0 0 420 340" role="img" aria-label={label}>
      {[25, 50, 75, 100].map((ring) => (
        <polygon key={ring} points={poly(axes.map(() => ring))} fill="none" stroke="#E2E6EA" />
      ))}
      {axes.map((axis, i) => {
        const [x, y] = radarPoint(i, axes.length, 100);
        const [lx, ly] = radarPoint(i, axes.length, 120);
        return (
          <g key={axis.key}>
            <line x1={CX} y1={CY} x2={x} y2={y} stroke="#E2E6EA" />
            <text x={lx} y={ly} textAnchor="middle" dominantBaseline="middle" fontSize="13" fill="#555">{axis.label}</text>
          </g>
        );
      })}
      {series.map((s, n) => (
        <polygon
          key={s.name}
          points={poly(axes.map((a) => s.axes.find((x) => x.key === a.key)?.value ?? 0))}
          fill={COLORS[n % COLORS.length]}
          fillOpacity={0.12}
          stroke={COLORS[n % COLORS.length]}
          strokeWidth={2}
        >
          <title>{s.name}</title>
        </polygon>
      ))}
    </svg>
  );
}
