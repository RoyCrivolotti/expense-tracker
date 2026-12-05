/**
 * A fresh world for one rollup run: SQLite with the migrations, both owners allowed, the clock pinned, and
 * reference rows for each owner. `migrate` lets a run use a different database, such as one whose triggers
 * have been weakened.
 */
import { createExpenseWorld, pinClock, type World } from './expenseWorld'
import { seedReference, seeded, type Kit } from './rollupKit'
import type { Sqlite } from './rollupOracle'

export async function newKit(
  sqlite: Sqlite,
  d1: Parameters<typeof createExpenseWorld>[1],
  seed: number,
): Promise<Kit> {
  pinClock('2026-10-15')
  const world: World = createExpenseWorld(sqlite, d1)
  const k: Kit = { world, sqlite, rng: seeded(seed), history: [] }
  await seedReference(k)
  return k
}

/**
 * Today's routes read `ledger_months` before they add a row to a month (`monthRoom.ts`), and a database from before
 * migration 0039 has no such table, so every write to it would fail. An empty stand-in gives every month room. Drop it
 * with the function this returns before 0039 runs, so the migration creates the real table and fills it itself.
 */
export function standInForMonths(sqlite: Pick<Sqlite, 'exec'>): () => void {
  sqlite.exec('CREATE TABLE ledger_months (owner TEXT NOT NULL, budget_month TEXT NOT NULL, n INTEGER NOT NULL)')
  return () => sqlite.exec('DROP TABLE ledger_months')
}
