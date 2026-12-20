// @vitest-environment node
/**
 * The copy of the operator's ledger to staging, between two databases built from the migrations. Production holds a row
 * of seven people in every table, so whatever reaches staging says whose it was.
 */
import type { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { migratedDatabase } from '#src/testing/sqliteD1.ts'
import { EMPTIED_TABLES, KEPT_TABLES } from '#scripts/demo/sql.ts'
import { parseArgs } from '#scripts/demo/cli.ts'
import { tableNames } from '#scripts/demo/testKit.ts'
import { SEED_ARGS, readOwnLedger, runSeed } from './run'
import { LINKS, RULES, selectOf } from './rules'
import { OPERATOR, OTHERS, SOURCE, TARGET, bothEnds, deployed, numberOf, production, seedOptions } from './testKit'

type Cells = Record<string, unknown>
const rowsOf = (
  db: DatabaseSync,
  table: string,
) => db.prepare(`SELECT * FROM "${table}"`).all() as Cells[]
const dataTables = (db: DatabaseSync) => tableNames(db).filter((t) => t !== '_migrations' && !t.startsWith('sqlite_'))

/** Every cell of a database that could only have come from `owner`, as `table.column`. */
function tracesOf(
  db: DatabaseSync,
  owner: string,
): string[] {
  const isTheirs = (cell: unknown) =>
    cell === owner || cell === numberOf(owner) || (typeof cell === 'string' && cell.includes(`"${owner}"`))
  return dataTables(db).flatMap((table) =>
    rowsOf(db, table).flatMap((row) =>
      Object.entries(row)
        .filter(([, cell]) => isTheirs(cell))
        .map(([column]) => `${table}.${column}`),
    ),
  )
}
const ids = { remote: { local: undefined, dev: { d1DatabaseId: 'dev-id', d1DatabaseName: TARGET } } }

describe('what the copy takes', () => {
  it('leaves no trace of anybody else, in any column of any table', () => {
    const source = production()
    for (const other of OTHERS) expect(tracesOf(source, other).length).toBeGreaterThan(dataTables(source).length)
    const target = deployed()

    runSeed(bothEnds(source, target), seedOptions())

    for (const other of OTHERS) expect(tracesOf(target, other), other).toEqual([])
    expect(tracesOf(target, OPERATOR)).not.toEqual([])
    expect(target.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  })

  it('is each of the operator’s own rows, cell for cell, and nothing of a table that is left out', () => {
    const source = production()
    const target = deployed()
    runSeed(bothEnds(source, target), seedOptions())

    for (const [table, rule] of Object.entries(RULES)) {
      // The ledger's sums are made by staging's own triggers.
      if (table.startsWith('ledger_')) continue
      const own = rowsOf(source, table).filter((row) => Object.values(row).includes(numberOf(OPERATOR)))
      const named = rowsOf(source, table).filter((row) => row.owner === OPERATOR)
      const expected = own.length > 0 ? own : named
      expect(expected, table).toHaveLength(1)
      expect(rowsOf(target, table), table).toEqual(typeof rule === 'object' && 'leftOut' in rule ? [] : expected)
    }
    expect(rowsOf(target, 'ledger_months')).toEqual([expect.objectContaining({ owner: OPERATOR, n: 1 })])
  })

  it('is asked for by owner in every statement production is sent, and production is never exported or written', () => {
    const sent: string[][] = []
    const source = production()
    const before = dataTables(source).map((table) => rowsOf(source, table))
    runSeed(bothEnds(source, deployed(), sent), seedOptions())

    const asked = sent.filter((args) => args[2] === SOURCE)
    expect(asked.every((args) => args[1] === 'execute')).toBe(true)
    const [first, ...reads] = asked.map((args) => args.at(-1) ?? '')
    expect(first).toBe('SELECT name FROM _migrations')
    expect(reads).toHaveLength(Object.values(RULES).filter((r) => !(typeof r === 'object' && 'leftOut' in r)).length)
    for (const sql of reads) expect(sql).toMatch(/^SELECT \* FROM \w+ WHERE .*owner = 'o''perator@example\.com'\)?$/)
    expect(dataTables(source).map((table) => rowsOf(source, table))).toEqual(before)
  })

  it('replaces the copies of other people that an older run left on staging, and does not touch who may sign in', () => {
    const target = production()
    const kept = KEPT_TABLES.filter((table) => table !== 'sqlite_sequence')
    const before = kept.map((table) => rowsOf(target, table))

    runSeed(bothEnds(production(), target), seedOptions())

    for (const other of OTHERS) {
      const left = tracesOf(target, other).map((cell) => cell.split('.')[0])
      expect(left.filter((table) => !(KEPT_TABLES as readonly string[]).includes(table))).toEqual([])
    }
    expect(kept.map((table) => rowsOf(target, table))).toEqual(before)
  })
})

describe('a table', () => {
  it('has a rule here or is one of who may sign in, for every table the migrations make', () => {
    const tables = tableNames(migratedDatabase()).filter((t) => !t.startsWith('sqlite_'))
    const ruled = new Set([...Object.keys(RULES), ...KEPT_TABLES])

    expect(tables.filter((table) => !ruled.has(table))).toEqual([])
    expect(Object.keys(RULES).sort()).toEqual([...EMPTIED_TABLES].sort())
  })

  it('that names a person is copied by that name alone, and one copied by a parent names nobody', () => {
    const db = migratedDatabase()
    for (const [table, rule] of Object.entries(RULES)) {
      const columns = (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name)
      const naming = columns.filter((name) => /owner|email|user/.test(name))
      expect(naming, table).toEqual(typeof rule === 'object' && 'parent' in rule ? [] : ['owner'])
    }
  })

  it('that a migration adds stops the copy until it has a rule', () => {
    const target = deployed()
    target.exec('CREATE TABLE new_things (owner TEXT, note TEXT)')

    expect(() => runSeed(bothEnds(production(), target), seedOptions())).toThrow(/No rule for table\(s\) new_things/)
    expect(rowsOf(target, 'transactions')).toEqual([])
  })

  it('that would let staging act for the person, or that staging makes itself, is left out and never read', () => {
    const unread = Object.entries(RULES).filter(([table, rule]) => selectOf(table, rule, OPERATOR) === null)

    expect(unread.map(([table]) => table)).toEqual([
      'transaction_attachments',
      'capture_keys',
      'push_subscriptions',
      'push_settings',
      'owner_revision',
      'ledger_cells',
      'ledger_months',
    ])
  })
})

describe('a row that is not the operator’s', () => {
  it('stops the copy even when production answers with it', () => {
    const answering =
      (
        table: string,
        row: Record<string, string | number>,
      ) =>
      (sql: string) => (sql.startsWith(`SELECT * FROM ${table} `) ? [row] : [])

    expect(() => readOwnLedger(answering('accounts', { id: 1, owner: OTHERS[2] }), OPERATOR)).toThrow(
      '1 row(s) of accounts are not the operator',
    )
  })

  it('or points at one, stops the copy before staging is emptied', () => {
    const source = production()
    source.exec('PRAGMA foreign_keys = OFF')
    source.prepare('UPDATE transaction_labels SET label_id = ? WHERE transaction_id = ?').run(1000, numberOf(OPERATOR))
    const target = production()
    const before = dataTables(target).map((table) => rowsOf(target, table))

    expect(() => runSeed(bothEnds(source, target), seedOptions())).toThrow(
      '1 row(s) of transaction_labels point at labels that were not copied: production changed while',
    )
    expect(dataTables(target).map((table) => rowsOf(target, table))).toEqual(before)
  })

  it('is looked for along every reference the database enforces between copied tables', () => {
    const db = migratedDatabase()
    const enforced = Object.keys(RULES).flatMap((table) =>
      (db.prepare(`PRAGMA foreign_key_list(${table})`).all() as { from: string; table: string }[]).map(
        (key) => `${table}.${key.from} -> ${key.table}`,
      ),
    )
    const looked = Object.entries(LINKS).flatMap(([table, links]) =>
      Object.entries(links).map(([column, target]) => `${table}.${column} -> ${target}`),
    )
    expect(looked.sort()).toEqual(enforced.sort())
  })
})

describe('the copy refuses', () => {
  const run = (
    overrides: Parameters<typeof seedOptions>[0],
    source = production(),
    target = deployed(),
  ) => {
    const sent: string[][] = []
    const act = () => runSeed(bothEnds(source, target, sent), seedOptions(overrides))
    return { act, sent, target }
  }
  const wrote = (sent: string[][]) => sent.some((args) => args[1] === 'execute' && !/^SELECT/.test(args.at(-1) ?? ''))

  it.each([
    ['an owner production holds nothing of', { owner: 'nobody@example.com' }, /holds nothing of the owner/],
    ['an owner that is no address, as the one left blank', { owner: '' }, /must be an email address/],
    ['one database as both ends', { source: TARGET }, /Both ends/],
    [
      'a target that is not the one of config/dev.json',
      { ...ids.remote, dev: { d1DatabaseId: 'dev-id', d1DatabaseName: 'x-dev' } },
      /config\/dev/,
    ],
    ['a target with production’s id', { ...ids.remote, productionIds: ['dev-id'] }, /production/],
  ])('%s, having written nothing', (_, overrides, problem) => {
    const { act, sent } = run(overrides)

    expect(act).toThrow(problem)
    expect(wrote(sent)).toBe(false)
  })

  it.each([
    ['production', 0],
    ['staging', 1],
  ])('two databases when %s is a migration behind', (_, behind) => {
    const ends = [production(), deployed()]
    const { name: last } = ends[behind].prepare('SELECT MAX(name) AS name FROM _migrations').get() as { name: string }
    ends[behind].prepare('DELETE FROM _migrations WHERE name = ?').run(last)
    const { act, sent } = run({}, ends[0], ends[1])

    expect(act).toThrow(`differ by 1 migration(s), first ${last}`)
    expect(wrote(sent)).toBe(false)
  })

  it('to name another person on the command line', () => {
    expect(() => parseArgs(['--owner', OTHERS[0]], SEED_ARGS)).toThrow(/Unknown option/)
  })
})

describe('what the copy says', () => {
  it('is the counts without --replace-all-data, and writes nothing', () => {
    const lines: string[] = []
    const sent: string[][] = []
    const target = production()
    runSeed(bothEnds(production(), target, sent), seedOptions({ replace: false, log: (line) => lines.push(line) }))

    expect(lines.join('\n')).toMatch(/one person, the operator:\n {2}accounts +1\n/)
    expect(lines.at(-1)).toBe(
      "Nothing written. Add --replace-all-data to replace the emptied tables with the operator's own ledger.",
    )
    expect(sent.every((args) => /^SELECT/.test(args.at(-1) ?? ''))).toBe(true)
  })

  it('names nobody, and takes a restore point of staging before the first write, on Cloudflare', () => {
    const lines: string[] = []
    const sent: string[][] = []
    const target = deployed()
    runSeed(bothEnds(production(), target, sent), seedOptions({ ...ids.remote, log: (line) => lines.push(line) }))

    for (const person of [OPERATOR, ...OTHERS.filter((other) => other.includes('@example'))]) {
      expect(lines.join('\n')).not.toContain(person)
    }
    const point = sent.findIndex((args) => args[1] === 'time-travel')
    expect(sent[point]).toContain(TARGET)
    expect(point).toBeLessThan(sent.findIndex((args) => /^DELETE/.test(args.at(-1) ?? '')))
    expect(rowsOf(target, 'transactions')).toHaveLength(1)
  })
})
