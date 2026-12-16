import type { Queue } from 'bullmq';

const CHECK_MS = 60_000;

/**
 * `upsertJobScheduler`, kept true: a flushed or replaced Redis forgets every schedule, and boot is otherwise the only
 * time they are written. Stops by itself once the queue is closed.
 */
export async function keepScheduled(
  queue: Queue,
  id: string,
  repeat: { pattern: string },
  template: { name: string; data: object },
  checkMs = CHECK_MS,
): Promise<void> {
  await queue.upsertJobScheduler(id, repeat, template);
  const timer = setInterval(() => {
    if (queue.closing) {
      clearInterval(timer);
      return;
    }
    void (async () => {
      if (!(await queue.getJobScheduler(id))) await queue.upsertJobScheduler(id, repeat, template);
    })().catch(() => undefined);
  }, checkMs);
  timer.unref();
}
