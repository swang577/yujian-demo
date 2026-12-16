type Span = { id: string; startAt: string; endAt: string };

/** Keep the selection one unbroken run: extend at either end, trim an end, otherwise start over. */
export function toggleRun(slots: Span[], picked: string[], id: string): string[] {
  const run = slots.filter((s) => picked.includes(s.id)).sort((a, b) => a.startAt.localeCompare(b.startAt));
  const hit = slots.find((s) => s.id === id);
  if (!hit) return picked;
  if (picked.includes(id)) {
    return id === run[0]?.id || id === run[run.length - 1]?.id ? run.filter((s) => s.id !== id).map((s) => s.id) : [id];
  }
  if (run.length && hit.endAt === run[0]!.startAt) return [id, ...run.map((s) => s.id)];
  if (run.length && hit.startAt === run[run.length - 1]!.endAt) return [...run.map((s) => s.id), id];
  return [id];
}
