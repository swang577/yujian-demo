import type { Pool } from 'pg';

/** Other add-ons may be switched off; their tables are read only when they exist. */
export async function presentTables(pool: Pool): Promise<(name: string) => boolean> {
  const names = [
    'mod_court_booking.court_booking',
    'mod_coaching.lesson_booking',
    'mod_classes.enrollment',
    'mod_packages.package_ledger',
    'mod_front_desk.front_desk_order_link',
    'mod_scheduling.no_show',
  ];
  const rows = await pool.query<{ name: string }>(`SELECT name FROM unnest($1::text[]) AS name WHERE to_regclass(name) IS NOT NULL`, [
    names,
  ]);
  const found = new Set(rows.rows.map((row) => row.name));
  return (name) => found.has(name);
}
