export interface DomainEvent {
  id: string;
  name: string;
  payload: unknown;
}

export interface DbClient {
  query(sql: string, params?: readonly unknown[]): Promise<{ rowCount: number | null }>;
}

export interface EventHandler {
  id: string;
  moduleId: string;
  event: string;
  handle(payload: unknown, event: DomainEvent, client: DbClient): Promise<void>;
}

export async function deliverToConsumer(
  event: DomainEvent,
  moduleId: string,
  handlers: readonly EventHandler[],
  client: DbClient,
): Promise<void> {
  const existing = await client.query(
    'SELECT 1 FROM kernel.processed_events WHERE consumer_module = $1 AND event_id = $2',
    [moduleId, event.id],
  );
  if ((existing.rowCount ?? 0) > 0) return;
  const matched = handlers.filter((handler) => handler.moduleId === moduleId && handler.event === event.name);
  if (matched.length === 0) return;
  for (const handler of matched) {
    await handler.handle(event.payload, event, client);
  }
  // Receipt is written on the same DB client as the handler so a rollback cannot leave side effects without an idempotency record (or vice versa).
  await client.query('INSERT INTO kernel.processed_events (consumer_module, event_id) VALUES ($1, $2)', [
    moduleId,
    event.id,
  ]);
}
