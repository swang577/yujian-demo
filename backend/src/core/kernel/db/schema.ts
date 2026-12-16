import { integer, jsonb, pgSchema, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const kernelSchema = pgSchema('kernel');

export const eventOutboxStatus = kernelSchema.enum('event_outbox_status', ['pending', 'published', 'failed']);

export const eventOutbox = kernelSchema.table('event_outbox', {
  id: uuid('id').primaryKey(),
  eventName: text('event_name').notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  publishedAt: timestamp('published_at', { withTimezone: true }),
  status: eventOutboxStatus('status').notNull().default('pending'),
  retries: integer('retries').notNull().default(0),
  retryAt: timestamp('retry_at', { withTimezone: true }),
});

export const processedEvents = kernelSchema.table(
  'processed_events',
  {
    consumerModule: text('consumer_module').notNull(),
    eventId: uuid('event_id').notNull(),
    processedAt: timestamp('processed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.consumerModule, table.eventId] })],
);

export const kernelTables = { eventOutbox, processedEvents };
