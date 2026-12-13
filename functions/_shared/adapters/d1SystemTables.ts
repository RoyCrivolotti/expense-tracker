import { SYSTEM_COLUMNS, SYSTEM_TABLES, type SystemRow, type SystemTable, type SystemTables } from '../backupSystem'

/** Every table in one batch, which is one transaction: a sign-in can never be exported without its person. */
export async function readSystemTables(db: D1Database): Promise<SystemTables> {
  const results = await db.batch<SystemRow>([
    ...SYSTEM_TABLES.map((table) => db.prepare(`SELECT ${SYSTEM_COLUMNS[table].join(', ')} FROM ${table}`)),
    db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'users'"),
  ])
  const tables = Object.fromEntries(SYSTEM_TABLES.map((table, i) => [table, results[i]?.results ?? []]))
  const highestUserNumber = Number(results[SYSTEM_TABLES.length]?.results[0]?.seq ?? 0)
  return { ...(tables as Record<SystemTable, SystemRow[]>), highestUserNumber }
}
