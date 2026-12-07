// @vitest-environment node
/**
 * The demo ledger and the SQL made from it: the same day gives the same SQL, every statement fits in what D1 takes,
 * every table the migrations make has a rule, and the SQL applies to a database at the current schema with foreign
 * keys on. `functions/api/expenses/demoLedger.client.integration.test.ts` reads it back through the routes.
 */
import type { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { migratedDatabase } from '#src/testing/sqliteD1.ts'
import { DEMO_MONTHS, buildDemoLedger, shiftMonth, type DemoLedger } from './ledger'
import {
  EMPTIED_TABLES,
  KEPT_TABLES,
  batches,
  deleteStatements,
  insertStatements,
  isHostTable,
  rowCounts,
  seedStatements,
  unclassifiedTables,
} from './sql'

const TODAY = '2026-12-07'
const OWNER = 'demo-owner@example.com'
/** D1 refuses a statement longer than this. */
const D1_STATEMENT_LIMIT = 100_000

const rowsOf = (
  ledger: DemoLedger,
  table: string,
) => ledger.tables.find((t) => t.table === table)?.rows ?? []

const tableNames = (db: DatabaseSync): string[] =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map(
    (r) => r.name,
  )

describe('the demo ledger', () => {
  it('is the same SQL for the same day, and moves with the day', () => {
    const now = buildDemoLedger({ owner: OWNER, today: TODAY })
    expect(seedStatements(buildDemoLedger({ owner: OWNER, today: TODAY }))).toEqual(seedStatements(now))
    const later = buildDemoLedger({ owner: OWNER, today: '2027-03-07' })
    expect(seedStatements(later)).not.toEqual(seedStatements(now))
    const months = (l: DemoLedger) => [...new Set(rowsOf(l, 'transactions').map((r) => String(r.budget_month)))].sort()
    expect(months(now)).toHaveLength(DEMO_MONTHS)
    expect(months(later)).toEqual(months(now).map((m) => shiftMonth(m, 3)))
  })

  it('puts nothing after today but a plan payment due this month, whatever the day', () => {
    for (const today of ['2026-12-01', '2027-02-28', '2028-02-29', '2027-01-31']) {
      const rows = rowsOf(buildDemoLedger({ owner: OWNER, today }), 'transactions')
      const late = rows.filter((r) => String(r.date) > today)
      expect(
        late.every((r) => r.plan_id !== null && r.budget_month === today.slice(0, 7)),
        today,
      ).toBe(true)
      expect(
        rows.every((r) => !Number.isNaN(Date.parse(`${String(r.date)}T00:00:00Z`))),
        today,
      ).toBe(true)
    }
  })

  it('refuses a day that is not one, and an owner that is not an email', () => {
    for (const today of ['2026-13-01', '2026-02-30', '7 Dec', '']) {
      expect(() => buildDemoLedger({ owner: OWNER, today }), today).toThrow(/YYYY-MM-DD/)
    }
    expect(() => buildDemoLedger({ owner: 'nobody', today: TODAY })).toThrow(/email/)
  })

  it('crosses a year end the same as any other month', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01')
    expect(shiftMonth('2027-01', -1)).toBe('2026-12')
    expect(shiftMonth('2026-05', -17)).toBe('2024-12')
  })
})

describe('the SQL', () => {
  it('has a rule for every table the migrations make, and no rule for a table they do not', () => {
    const names = tableNames(migratedDatabase())
    expect(unclassifiedTables(names)).toEqual([])
    for (const t of [...EMPTIED_TABLES, ...KEPT_TABLES]) expect(names, t).toContain(t)
    expect(unclassifiedTables([...names, 'new_table', '_cf_KV', 'sqlite_stat1'])).toEqual(['new_table'])
    expect(isHostTable('sqlite_sequence')).toBe(false)
  })

  it('applies to a database at the current schema, with foreign keys on, and holds what it says', () => {
    const db = migratedDatabase()
    db.exec('PRAGMA foreign_keys = ON')
    const ledger = buildDemoLedger({ owner: OWNER, today: TODAY })
    for (const s of [...deleteStatements(tableNames(db)), ...seedStatements(ledger)]) db.exec(s)
    for (const [table, n] of Object.entries(rowCounts(ledger))) {
      expect(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get(), table).toEqual({ n })
    }
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    expect(db.prepare('SELECT COUNT(*) AS n FROM ledger_months').get()).toEqual({ n: DEMO_MONTHS })
    expect(db.prepare('SELECT COUNT(*) AS n FROM settings WHERE owner <> ?').get(OWNER)).toEqual({ n: 0 })
  })

  it('keeps every statement and every batch within what D1 takes in one go', () => {
    const statements = seedStatements(buildDemoLedger({ owner: OWNER, today: TODAY }))
    for (const s of statements) expect(Buffer.byteLength(s)).toBeLessThan(D1_STATEMENT_LIMIT)
    for (const group of batches(statements)) {
      expect(Buffer.byteLength(group.join(';\n'))).toBeLessThan(D1_STATEMENT_LIMIT)
    }
    expect(batches(['a', 'b', 'c'], 4)).toEqual([['a', 'b'], ['c']])
    expect(batches([])).toEqual([])
  })

  it('writes values that read back as they were', () => {
    const db = migratedDatabase()
    const row = { id: 9, owner: OWNER, name: "O'Brien's", color: '#000', description: null, sort_order: 1, active: 1 }
    for (const s of insertStatements('labels', [row])) db.exec(s)
    expect(db.prepare('SELECT name, description FROM labels WHERE id = 9').get()).toEqual({
      name: "O'Brien's",
      description: null,
    })
  })

  it('refuses rows it cannot write as one statement', () => {
    expect(() => insertStatements('t', [{ a: 1 }, { b: 2 }])).toThrow(/same columns/)
    expect(() => insertStatements('t', [{ a: Number.NaN }])).toThrow(/Not a number/)
    expect(() => insertStatements('t', [{ a: 'x'.repeat(200) }], 100)).toThrow(/longer than a statement/)
    expect(insertStatements('t', [])).toEqual([])
    expect(insertStatements('t', [{ a: 1 }, { a: 2 }, { a: 3 }], 36)).toHaveLength(2)
  })
})
