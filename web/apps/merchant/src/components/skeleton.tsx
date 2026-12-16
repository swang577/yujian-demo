export function Skeleton({ rows = 4, label }: { rows?: number; label: string }) {
  return (
    <div className="sheet" aria-busy="true" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton skeleton-row" />
      ))}
    </div>
  );
}
