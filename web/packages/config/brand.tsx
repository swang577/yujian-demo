import brand from './brand.json';

export { brand };

/** Decorative mark. Name the adjacent text or enclosing link. */
export function BrandMark({ size = 36, inverse = false }: { size?: number; inverse?: boolean }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 64 64" style={{ flexShrink: 0, verticalAlign: 'middle' }}>
      <rect width="64" height="64" rx="15" fill={inverse ? '#fff' : brand.color} />
      <path d={brand.path} fill={inverse ? brand.color : '#fff'} />
    </svg>
  );
}
