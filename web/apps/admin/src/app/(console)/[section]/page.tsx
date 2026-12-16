import { notFound, redirect } from 'next/navigation';

/** Catch-all: the A1 gear placeholder URLs now live on one gear data page. */
export default async function SectionPage({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  if (['gear-catalog', 'gear-ratings', 'gear-search'].includes(section)) redirect('/gear');
  notFound();
}
