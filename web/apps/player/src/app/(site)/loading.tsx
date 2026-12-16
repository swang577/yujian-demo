import { Skeleton } from '@/components/ui';

export default function Loading() {
  return (
    <div className="wrap page-end" aria-busy="true">
      <Skeleton height={36} width="55%" />
      <div style={{ height: 16 }} />
      <Skeleton height={120} />
      <div style={{ height: 12 }} />
      <Skeleton height={72} />
      <div style={{ height: 12 }} />
      <Skeleton height={72} />
    </div>
  );
}
