/**
 * The export of the sign-in tables turned back into rows, in a new and empty database (docs/BACKUPS.md). Like
 * `restoreSql.ts` it only writes text.
 */
import { SYSTEM_COLUMNS, SYSTEM_TABLES, type SystemTables } from './backupSystem'
import { insert, literal } from './sqlText'

/** The address migrations 0003 and 0011 leave rows under, which migration 0049 makes a person of in any new database. */
const PLACEHOLDER = 'owner@example.com'

/**
 * The statements that put the export of the sign-in tables into a new, empty database. The first stops the script in a
 * database that already has a sign-in, so it cannot be applied over people who are there.
 */
export function systemRestoreStatements(tables: SystemTables): string[] {
  const rows = SYSTEM_TABLES.flatMap((table) =>
    tables[table].map((row) =>
      insert(table, Object.fromEntries(SYSTEM_COLUMNS[table].map((column) => [column, row[column] ?? null]))),
    ),
  )
  const highest = tables.highestUserNumber
  const numbered = Math.max(0, ...tables.users.map((user) => Number(user.id)))
  // Holding the number for a moment is what tells the database never to give it, or a lower one, to anyone else.
  const hold =
    highest > numbered
      ? [insert('users', { id: highest, created_at: '' }), `DELETE FROM users WHERE id = ${literal(highest)}`]
      : []
  return [
    'INSERT INTO users (created_at) SELECT NULL WHERE EXISTS (SELECT 1 FROM user_identities)',
    `DELETE FROM users WHERE legacy_owner = ${literal(PLACEHOLDER)}`,
    ...rows,
    ...hold,
  ]
}

export function systemRestoreScript(
  tables: SystemTables,
  generatedAt: string,
): string {
  const statements = systemRestoreStatements(tables)
  return [
    `-- Restore of the sign-in tables: ${statements.length} statements, generated ${generatedAt}.`,
    '-- Apply only to a new, empty database that has every migration.',
    ...statements.map((sql) => `${sql};`),
    '',
  ].join('\n')
}
