import { pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const templateSchema = pgSchema('mod_template');

export const pings = templateSchema.table('pings', {
  id: uuid('id').primaryKey(),
  message: text('message').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const handled = templateSchema.table('handled', {
  eventId: uuid('event_id').primaryKey(),
  handledAt: timestamp('handled_at', { withTimezone: true }).notNull().defaultNow(),
});

export const templateTables = { pings, handled };
