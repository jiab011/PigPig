// Intentionally empty by default.
// Add Drizzle tables here when the site actually needs a database.
// See examples/d1/db/schema.ts for an opt-in example.
import { sqliteTable, text, integer, primaryKey, index } from 'drizzle-orm/sqlite-core';
export const records = sqliteTable('records', {
  owner: text('owner').notNull(),
  kind: text('kind').notNull(),
  id: text('id').notNull(),
  payload: text('payload').notNull(),
  updated: text('updated').notNull(),
  deleted: integer('deleted').notNull().default(0),
}, t => [primaryKey({ columns: [t.owner, t.kind, t.id] }), index('records_owner_deleted_updated').on(t.owner, t.deleted, t.updated)]);
