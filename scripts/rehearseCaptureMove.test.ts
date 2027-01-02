// @vitest-environment node
// The rehearsal of the one-off move, on a database that undoes a failed batch and on one that does not.
import type { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import { migratedDatabase, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { madeUpBanks } from './copyCaptureWord/madeUpBanks'
import { NOBODY, rehearsal } from './rehearse-capture-move'

let sqlite: DatabaseSync
let whole: D1Database
let said: string[]
const log = (line: string) => void said.push(line)
const TABLES = ['capture_cards', 'capture_templates', 'capture_events', 'capture_counters', 'recommendations']
const snapshot = () => JSON.stringify(TABLES.map((t) => sqlite.prepare(`SELECT * FROM ${t}`).all()))
const leftover = () =>
  sqlite
    .prepare("INSERT INTO capture_counters (owner, source, day) VALUES (?, 'rehearsal-new', '2026-11-02')")
    .run(NOBODY)

/** A database that runs a batch a statement at a time and keeps what ran before the one that failed. */
const piecemeal = (): D1Database =>
  ({
    prepare: (sql: string) => whole.prepare(sql),
    batch: async (statements: D1PreparedStatement[]) => {
      for (const statement of statements) await statement.run()
      return []
    },
  }) as unknown as D1Database

beforeEach(async () => {
  sqlite = migratedDatabase()
  whole = sqliteD1(sqlite)
  said = []
  await madeUpBanks(sqlite, 'north')
})

describe('the rehearsal', () => {
  it.each<[string, () => D1Database, number, RegExp, number]>([
    ['undoes a failed batch', () => whole, 0, /^GOOD/, 0],
    ['keeps half of one', piecemeal, 2, /^NOT GOOD/, 2],
  ])('tells a database that %s, and leaves nothing on it', async (_name, db, code, verdict, wrong) => {
    const before = snapshot()
    expect(await rehearsal(db(), { apply: true, remove: false }, log)).toBe(code)
    expect(said.at(-1)).toMatch(verdict)
    expect(said.filter((line) => line.startsWith('WRONG'))).toHaveLength(wrong)
    expect(said).toContain('Everybody else’s rows: as many as before'.replace('’', "'"))
    expect(snapshot()).toBe(before)
  })

  it('writes nothing unless told to', async () => {
    const before = snapshot()
    expect(await rehearsal(whole, { apply: false, remove: false }, log)).toBe(1)
    expect(snapshot()).toBe(before)
  })

  it('refuses while rows of an earlier one are there, and takes those out when asked', async () => {
    const before = snapshot()
    leftover()
    await expect(rehearsal(whole, { apply: true, remove: false }, log)).rejects.toThrow(/earlier rehearsal/)
    expect(await rehearsal(whole, { apply: true, remove: true }, log)).toBe(0)
    expect(snapshot()).toBe(before)
  })
})
