// @vitest-environment node
/**
 * The reset that puts the demo ledger in the staging database, driven through a wrangler that answers from SQLite:
 * what it refuses, that it reads before it writes, that it keeps sign-in and the migration record, and that a remote
 * run takes a restore point first.
 */
import { describe, expect, it } from 'vitest'
import { buildDemoLedger } from './ledger'
import { RESET_ARGS, parseWranglerJson, runReset } from './reset'
import { parseArgs } from './cli'
import { KEPT_TABLES, rowCounts } from './sql'
import { DEV, OWNER, PROD_ID, TODAY, deployedDatabase, fakeWrangler, migrationNames, resetOptions } from './testKit'

const remote = { local: undefined, dev: DEV, database: DEV.d1DatabaseName }

describe('the reset', () => {
  it('empties every data table, fills it with the demo ledger and leaves sign-in and migrations alone', () => {
    const db = deployedDatabase()
    for (const sql of [
      "INSERT INTO categories (id, owner, name) VALUES (500, 'someone@example.com', 'Old')",
      "INSERT INTO accounts (id, owner, name, kind, settlement) VALUES (500, 'someone@example.com', 'Old', 'credit', 'deferred')",
      "INSERT INTO labels (id, owner, name, color) VALUES (500, 'someone@example.com', 'Old', '#000')",
      `INSERT INTO transactions (id, owner, date, budget_month, account_id, category_id, type, amount_cents)
       VALUES (5000, 'someone@example.com', '2020-01-01', '2020-01', 500, 500, 'expense', 1)`,
      'INSERT INTO transaction_labels (transaction_id, label_id) VALUES (5000, 500)',
      "INSERT INTO account_statements (owner, account_id, year_month, paid) VALUES ('someone@example.com', 500, '2020-01', 1)",
      "INSERT INTO owner_revision (owner, token) VALUES ('someone@example.com', 'r1')",
    ])
      db.exec(sql)
    const count = (t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n
    const kept = KEPT_TABLES.filter((t) => t !== 'sqlite_sequence')
    const before = kept.map(count)

    const result = runReset(fakeWrangler(db), resetOptions())

    expect(result.before.transactions).toBe(1)
    for (const [table, n] of Object.entries(rowCounts(buildDemoLedger({ owner: OWNER, today: TODAY })))) {
      expect(result.after?.[table], table).toBe(n)
    }
    expect(kept.map(count)).toEqual(before)
    expect(count('owner_revision')).toBe(0)
    expect(db.prepare('SELECT COUNT(*) AS n FROM transactions WHERE owner <> ?').get(OWNER)).toEqual({ n: 0 })
  })

  it('writes nothing without --replace-all-data', () => {
    const db = deployedDatabase()
    const sent: string[][] = []
    const lines: string[] = []
    const result = runReset(fakeWrangler(db, sent), resetOptions({ replace: false, log: (l) => lines.push(l) }))
    expect(result.after).toBeUndefined()
    expect(sent.every((args) => /^SELECT/.test(args[args.indexOf('--command') + 1] ?? ''))).toBe(true)
    expect(lines.join('\n')).toMatch(/Nothing written/)
  })

  it('takes a restore point before it writes to a remote database, and never prints the owner', () => {
    const db = deployedDatabase()
    const sent: string[][] = []
    const lines: string[] = []
    const result = runReset(fakeWrangler(db, sent), resetOptions({ ...remote, log: (l) => lines.push(l) }))
    expect(result.bookmark).toBe('bookmark-1')
    const bookmark = sent.findIndex((args) => args[1] === 'time-travel')
    const firstWrite = sent.findIndex((args) => /^DELETE/.test(args.at(-1) ?? ''))
    expect(bookmark).toBeGreaterThan(-1)
    expect(bookmark).toBeLessThan(firstWrite)
    expect(sent.every((args) => args.includes('--remote') || args[1] !== 'execute')).toBe(true)
    expect(lines.join('\n')).toContain('time-travel restore demo-dev --bookmark=bookmark-1')
    expect(lines.join('\n')).not.toContain(OWNER)
  })

  it('refuses production by name, by id in the repository and by what Cloudflare says', () => {
    const db = deployedDatabase()
    expect(() => runReset(fakeWrangler(db), resetOptions({ database: 'roy-expenses' }))).toThrow(/production/)
    const prod = fakeWrangler(db, [], { uuid: PROD_ID, name: DEV.d1DatabaseName })
    expect(() => runReset(prod, resetOptions(remote))).toThrow(/production/)
    const devIsProd = { ...remote, dev: { ...DEV, d1DatabaseId: PROD_ID } }
    expect(() => runReset(prod, resetOptions(devIsProd))).toThrow(/production/)
  })

  it('refuses any remote database but the one config/dev.json names, as Cloudflare names it', () => {
    const db = deployedDatabase()
    expect(() => runReset(fakeWrangler(db), resetOptions({ ...remote, database: 'other-dev' }))).toThrow(/config\/dev/)
    expect(() => runReset(fakeWrangler(db), resetOptions({ ...remote, dev: undefined }))).toThrow(/config\/dev/)
    const moved = fakeWrangler(db, [], { uuid: 'another-id', name: DEV.d1DatabaseName })
    expect(() => runReset(moved, resetOptions(remote))).toThrow(/different database/)
    const unnamed = fakeWrangler(db, [], { uuid: '', name: '' })
    expect(() => runReset(unnamed, resetOptions(remote))).toThrow(/which database/)
  })

  it('refuses a database that lacks a migration, or has no record of them, and runs none', () => {
    const db = deployedDatabase()
    const sent: string[][] = []
    const future = resetOptions({ migrations: [...migrationNames(), '9999_future'] })
    expect(() => runReset(fakeWrangler(db, sent), future)).toThrow(/lacks 1 migration/)
    expect(sent.every((args) => /^SELECT/.test(args.at(-1) ?? ''))).toBe(true)
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
    expect(() => runReset(fakeWrangler(new DatabaseSync(':memory:')), resetOptions())).toThrow(/_migrations/)
  })

  it('refuses a table it has no rule for', () => {
    const db = deployedDatabase()
    db.exec('CREATE TABLE new_things (id INTEGER)')
    expect(() => runReset(fakeWrangler(db), resetOptions())).toThrow(/new_things/)
  })

  it('refuses an owner who cannot sign in to the remote database, and only notes it locally', () => {
    const db = deployedDatabase()
    const stranger = { owner: 'stranger@example.com' }
    expect(() => runReset(fakeWrangler(db), resetOptions({ ...remote, ...stranger }))).toThrow(/allow-list/)
    expect(() => runReset(fakeWrangler(db), resetOptions({ ...remote, owner: 'nobody' }))).toThrow(/email/)
    const notes: string[] = []
    runReset(fakeWrangler(db), resetOptions({ ...stranger, replace: false, log: (l) => notes.push(l) }))
    expect(notes.join('\n')).toMatch(/Note: .*allow-list/)
    expect(notes.join('\n')).not.toContain(stranger.owner)
  })

  it('refuses to write without a restore point', () => {
    const db = deployedDatabase()
    const base = fakeWrangler(db)
    const noBookmark = (args: string[]) => (args[1] === 'time-travel' ? '{}' : base(args))
    expect(() => runReset(noBookmark, resetOptions(remote))).toThrow(/restore point/)
    expect(db.prepare('SELECT COUNT(*) AS n FROM transactions').get()).toEqual({ n: 0 })
  })
  it('refuses a remote reset when the repository names no production id to refuse', () => {
    const db = deployedDatabase()
    expect(() => runReset(fakeWrangler(db), resetOptions({ ...remote, productionIds: [] }))).toThrow(/No production/)
    expect(db.prepare('SELECT COUNT(*) AS n FROM transactions').get()).toEqual({ n: 0 })
  })

  it('prints the id Cloudflare gives the target before anything is written', () => {
    const lines: string[] = []
    runReset(fakeWrangler(deployedDatabase()), resetOptions({ ...remote, replace: false, log: (l) => lines.push(l) }))
    expect(lines[0]).toBe('Database: demo-dev, id dev-id as Cloudflare reports it')
  })

  it('saves the receipt keys before deleting their rows, and says how many go', () => {
    const db = deployedDatabase()
    db.exec(`INSERT INTO accounts (id, owner, name, kind, settlement) VALUES (1, 'x@example.com', 'A', 'debit', 'immediate');
      INSERT INTO categories (id, owner, name) VALUES (1, 'x@example.com', 'C');
      INSERT INTO transactions (id, owner, date, budget_month, account_id, category_id, type, amount_cents)
        VALUES (7, 'x@example.com', '2020-01-01', '2020-01', 1, 1, 'expense', 1);
      INSERT INTO transaction_attachments (owner, transaction_id, object_key, thumb_key, content_type, byte_size)
        VALUES ('x@example.com', 7, 'x@example.com/7/a.jpg', 'x@example.com/7/a_thumb.jpg', 'image/jpeg', 10),
               ('x@example.com', 7, 'x@example.com/7/b.pdf', NULL, 'application/pdf', 10)`)
    const lines: string[] = []
    let saved: string[] = []
    let rowsWhenSaved = -1
    const options = resetOptions({
      log: (l) => lines.push(l),
      saveReceiptKeys: (keys) => {
        saved = keys
        rowsWhenSaved = (db.prepare('SELECT COUNT(*) AS n FROM transaction_attachments').get() as { n: number }).n
        return '/kept/keys.txt'
      },
    })
    runReset(fakeWrangler(db), options)
    expect(saved).toEqual(['x@example.com/7/a.jpg', 'x@example.com/7/a_thumb.jpg', 'x@example.com/7/b.pdf'])
    expect(rowsWhenSaved).toBe(2)
    expect(lines).toContain('2 receipt row(s) go, and the files they name stay in R2.')
    expect(lines).toContain('Receipt keys saved to /kept/keys.txt')
    const dry: string[] = []
    let called = false
    runReset(
      fakeWrangler(deployedDatabase()),
      resetOptions({ replace: false, log: (l) => dry.push(l), saveReceiptKeys: () => ((called = true), '') }),
    )
    expect(called).toBe(false)
    expect(dry.join('\n')).not.toMatch(/receipt row/)
  })
})

describe('the command line', () => {
  it('refuses a mistyped option rather than falling back to the remote database', () => {
    const local = ['--database', 'x', '--config', 'w.toml', '--replace-all-data']
    expect(() => parseArgs(['--locl', '/tmp/db', ...local], RESET_ARGS)).toThrow(/Unknown option "--locl"/)
    expect(parseArgs(['--local', '/tmp/db', ...local], RESET_ARGS).get('local')).toBe('/tmp/db')
    expect(() => parseArgs(['--replace-all-data', 'yes'], RESET_ARGS)).toThrow(/takes no value/)
    expect(() => parseArgs(['--replace-all-data=true'], RESET_ARGS)).toThrow(/Unknown option/)
  })
})

describe("reading wrangler's output", () => {
  it('skips what it prints before the JSON, and refuses output with none', () => {
    expect(parseWranglerJson('warning: something\n[{"results":[]}]')).toEqual([{ results: [] }])
    expect(() => parseWranglerJson('no json here')).toThrow(/no JSON/)
    const db = deployedDatabase()
    const noResults = (args: string[]) => (args[1] === 'execute' ? '[{"success":true}]' : fakeWrangler(db)(args))
    expect(() => runReset(noResults, resetOptions())).toThrow(/query results/)
  })
})
