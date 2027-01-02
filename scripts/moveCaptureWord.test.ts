// @vitest-environment node
// The one-off move of a capture source word, against a database built from the real migrations. What a phone's messages
// become after it is in functions/api/recommendations/movedWord.integration.test.ts. Every person, bank, shop and number is invented.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { guardSql, isGuardFailure } from '#functions/_shared/batchGuard.ts'
import { shapeId } from '#src/domain/capture/shape.ts'
import { migratedDatabase, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { copyWord, moveWord, undoWord, unmoveWord } from './copy-capture-word'
import type { Ask } from './copyCaptureWord/copy'
import {
  MOVED_TABLES,
  applyMove,
  assertUndoable,
  moveStatements,
  planMove,
  reversed,
  undoMove,
  type Move,
} from './copyCaptureWord/move'
import { PERSON, WORDS, insertRow, madeUpBanks, type Message, type Row } from './copyCaptureWord/madeUpBanks'

const ASK: Ask = { person: PERSON, from: 'north', to: 'northcards' }

let sqlite: DatabaseSync
let db: D1Database

const all = (sql: string) => sqlite.prepare(sql).all() as Row[]
const insert = (
  table: string,
  row: Row,
) => insertRow(sqlite, table, row)

const EVERY_TABLE = () =>
  all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").map((t) =>
    String(t.name),
  )
/** The whole database, in the order its rows are kept, as text that two moments can be compared by. */
const snapshot = (tables: readonly string[] = EVERY_TABLE()) =>
  JSON.stringify(tables.map((t) => [t, all(`SELECT * FROM ${t}`)]))
const MINE = `owner = '${PERSON}' AND source = '${ASK.from}'`
const MOVED = `owner = '${PERSON}' AND source = '${ASK.to}'`
const rowsOf = (where: string) => MOVED_TABLES.map((t) => all(`SELECT * FROM ${t} WHERE ${where} ORDER BY rowid`))
/** Everything in those tables that is not the moved person's under the moved word. */
const others = () => JSON.stringify([...rowsOf(`NOT (${MINE}) AND NOT (${MOVED})`)])

beforeEach(async () => {
  sqlite = migratedDatabase()
  db = sqliteD1(sqlite)
  await madeUpBanks(sqlite, ASK.from)
})

const planned = async () => (await planMove(db, ASK)).move
async function moved(): Promise<Move> {
  const move = await planned()
  await applyMove(db, move)
  return move
}

describe('the made-up bank', () => {
  it('fills every column of every moved table, so none could change unseen', () => {
    const empty = MOVED_TABLES.flatMap((table) =>
      all(`SELECT name FROM pragma_table_info('${table}')`)
        .filter(({ name }) => all(`SELECT 1 FROM ${table} WHERE ${MINE} AND ${String(name)} IS NOT NULL`).length === 0)
        .map(({ name }) => `${table}.${String(name)}`),
    )
    expect(empty).toEqual([])
  })

  it('has the word in no table but the four that move', () => {
    const holders = EVERY_TABLE().filter((t) => all(`SELECT 1 FROM pragma_table_info('${t}') WHERE name = 'source'`)[0])
    expect(holders).toEqual([...MOVED_TABLES].sort())
  })
})

describe('a move', () => {
  it('changes the word and the marks of its rows, and nothing else of them', async () => {
    const before = rowsOf(MINE)
    const { marks } = await moved()
    const renamed = before.map((rows) =>
      rows.map((row) => ({
        ...row,
        source: ASK.to,
        ...(row.shape_id && { shape_id: marks[row.shape_id] ?? row.shape_id }),
      })),
    )
    expect(rowsOf(MOVED)).toEqual(renamed)
    expect(rowsOf(MINE)).toEqual([[], [], [], []])
  })

  it('leaves another bank, another person, the unreadable count and every other table as they were', async () => {
    const elsewhere = EVERY_TABLE().filter((t) => !(MOVED_TABLES as string[]).includes(t))
    const before = [others(), snapshot(elsewhere)]
    await moved()
    expect([others(), snapshot(elsewhere)]).toEqual(before)
  })

  it.each<[string, Message, 'north' | 'northcards']>([
    ['its text is still kept', 'kept', 'northcards'],
    ['its payment names the shop', 'named', 'northcards'],
    ['its shop is among the learned names', 'learned', 'northcards'],
    ['it named no shop', 'nobody', 'northcards'],
    ['its wording has no shop', 'plain', 'northcards'],
    ['its shop is known nowhere', 'lost', 'north'],
    ['its wording is gone', 'alone', 'north'],
  ])('a mark when %s is the one the Worker gives under the %s case’s word', async (_name, id, word) => {
    await moved()
    const [row] = all(`SELECT shape_id FROM capture_events WHERE id = '${id}-1'`)
    expect(row.shape_id).toBe(await shapeId(word, WORDS[id as keyof typeof WORDS]))
  })

  it('leaves a message without a mark without one', async () => {
    await moved()
    expect(all("SELECT shape_id FROM capture_events WHERE id = 'unmarked-1'")).toEqual([{ shape_id: null }])
  })

  it('says how many messages keep their old mark, and how many of those have no wording', async () => {
    expect((await planMove(db, ASK)).left).toEqual({ messages: 2, noWording: 1 })
  })
})

const ARRIVALS: Array<[string, (word: string) => unknown, RegExp]> = [
  [
    'a card',
    (source) => insert('capture_cards', { owner: PERSON, source, digits_kind: 'card', digits: '9', account_id: 1 }),
    /card ending 9|new card: card 9/,
  ],
  [
    'a wording',
    (source) =>
      insert('capture_templates', {
        ...{ owner: PERSON, source, template_id: 'late', title: 't', skeleton: 's' },
        ...{ first_seen: 'x', last_seen: 'x' },
      }),
    /wording:? late/,
  ],
  [
    'a message',
    (source) =>
      insert('capture_events', {
        ...{ id: 'late', owner: PERSON, key_id: 'k', source, replay_key: 'late', kind: 'push', occurred_at: 'x' },
        ...{ local_date: 'x', offset_minutes: 0, received_at: 'x' },
      }),
    / 1 messages|new message .*: late -/,
  ],
  [
    'a count of the day',
    (source) => insert('capture_counters', { owner: PERSON, source, day: '2026-11-04', received: 1 }),
    / 1 days counted|new day .*: 2026-11-04 1 0 0/,
  ],
]

describe('a move is refused and writes nothing', () => {
  it.each(ARRIVALS)('when the new word holds %s', async (_name, arrive, said) => {
    arrive(ASK.to)
    const before = snapshot()
    await expect(planMove(db, ASK)).rejects.toThrow(said)
    expect(snapshot()).toBe(before)
  })

  it.each<[string, Partial<Ask>, RegExp]>([
    ['nothing is under the old word', { from: 'south' }, /nothing to move/],
    ['the person has none of it', { person: 'kim@example.com' }, /nothing to move/],
    ['the words are the same', { to: 'north' }, /the same/],
    ['a word is not one', { to: 'North Cards' }, /source words/],
  ])('when %s', async (_name, other, said) => {
    await expect(planMove(db, { ...ASK, ...other })).rejects.toThrow(said)
  })

  it.each(ARRIVALS.flatMap(([name, arrive]) => [ASK.from, ASK.to].map((word) => [name, word, arrive] as const)))(
    'when %s arrives under "%s" after the plan was read',
    async (_name, word, arrive) => {
      const move = await planned()
      arrive(word)
      const before = snapshot()
      await expect(applyMove(db, move)).rejects.toSatisfy(isGuardFailure)
      expect(snapshot()).toBe(before)
    },
  )
})

const STATEMENTS = Array.from({ length: 9 }, (_, i) => i + 1)
const failing = () => db.prepare(guardSql('0 = 1'))

describe('a failure undoes all of it', () => {
  it('is tried after every statement there is', async () => {
    expect(moveStatements(db, await planned())).toHaveLength(STATEMENTS.length)
  })

  it.each(STATEMENTS)('of a move, after statement %i', async (n) => {
    const before = snapshot()
    await expect(db.batch(moveStatements(db, await planned()).toSpliced(n, 0, failing()))).rejects.toSatisfy(
      isGuardFailure,
    )
    expect(snapshot()).toBe(before)
  })

  it.each(STATEMENTS)('of an undo, after statement %i', async (n) => {
    const back = reversed(await moved())
    const before = snapshot()
    await expect(db.batch(moveStatements(db, back).toSpliced(n, 0, failing()))).rejects.toSatisfy(isGuardFailure)
    expect(snapshot()).toBe(before)
  })

  it.each([3, 4, 5, 6])('and a move that misses statement %i is stopped by the checks after it', async (n) => {
    const before = snapshot()
    await expect(db.batch(moveStatements(db, await planned()).toSpliced(n - 1, 1))).rejects.toSatisfy(isGuardFailure)
    expect(snapshot()).toBe(before)
  })

  it('and so is one that leaves an old mark it knows the new one of', async () => {
    const move = await planned()
    const [plain] = Object.keys(move.marks)
    const before = snapshot()
    const same = { ...move, marks: { ...move.marks, [plain]: plain } }
    await expect(applyMove(db, same)).rejects.toSatisfy(isGuardFailure)
    expect(snapshot()).toBe(before)
  })
})

/** The same old marks, each with the new mark of the next. */
function rotated(marks: Move['marks']): Move['marks'] {
  const made = Object.values(marks)
  return Object.fromEntries(Object.keys(marks).map((old, i) => [old, made[(i + 1) % made.length]]))
}

describe('an undo', () => {
  it('leaves the whole database as it was before the move', async () => {
    const before = snapshot()
    const move = await moved()
    expect(snapshot()).not.toBe(before)
    await assertUndoable(db, move)
    await undoMove(db, move)
    expect(snapshot()).toBe(before)
  })

  it('keeps what the person decided since', async () => {
    const move = await moved()
    sqlite.exec("UPDATE capture_templates SET accepts = 99 WHERE template_id = 'buys-1'")
    await assertUndoable(db, move)
    await undoMove(db, move)
    expect(all("SELECT source, accepts FROM capture_templates WHERE template_id = 'buys-1'")).toEqual([
      { source: 'north', accepts: 99 },
    ])
  })

  it.each(
    ARRIVALS.flatMap(([name, arrive, said]) => [ASK.from, ASK.to].map((word) => [name, word, arrive, said] as const)),
  )('is refused when %s came under "%s" since, and says so', async (_name, word, arrive, said) => {
    const move = await moved()
    arrive(word)
    const before = snapshot()
    await expect(assertUndoable(db, move)).rejects.toThrow(said)
    await expect(undoMove(db, move)).rejects.toSatisfy(isGuardFailure)
    expect(snapshot()).toBe(before)
  })

  it.each([
    [
      'a push that stored nothing was counted',
      'UPDATE capture_counters SET received = received + 1',
      /new day .*2026-11-02 9 0 0/,
    ],
    ['a card was unlinked', "DELETE FROM capture_cards WHERE digits = '4321'", /gone card: card 4321/],
  ])('is refused when %s', async (_name, sql, said) => {
    const move = await moved()
    sqlite.exec(sql)
    await expect(assertUndoable(db, move)).rejects.toThrow(said)
  })

  /** Each record names the right rows. What it says of their marks is not what the move did. */
  it.each<[string, (move: Move) => unknown, RegExp]>([
    [
      'is short of a mark',
      ({ marks }) => ({ marks: Object.fromEntries(Object.entries(marks).slice(1)) }),
      /gone message/,
    ],
    ['has no marks', () => ({ marks: {} }), /gone message/],
    ['gives two messages each other’s mark', ({ marks }) => ({ marks: rotated(marks) }), /gone message/],
    [
      'is short of a message',
      ({ rows }) => ({ rows: { ...rows, capture_events: rows.capture_events.slice(1) } }),
      /new message/,
    ],
    ['is short of a wording', ({ rows }) => ({ rows: { ...rows, capture_templates: [] } }), /new wording/],
    ['is short of a table', ({ rows }) => ({ rows: { ...rows, capture_cards: undefined } }), /not whole/],
    ['has no list of marks', () => ({ marks: undefined }), /not whole/],
  ])('is refused when the record %s', async (_name, change, said) => {
    const move = await moved()
    const record = { ...move, ...(change(move) as Partial<Move>) }
    const before = snapshot()
    await expect(assertUndoable(db, record)).rejects.toThrow(said)
    expect(snapshot()).toBe(before)
  })

  it.each<[string, (move: Move) => Partial<Move>]>([
    ['is short of a mark', ({ marks }) => ({ marks: Object.fromEntries(Object.entries(marks).slice(1)) })],
    ['gives two messages each other’s mark', ({ marks }) => ({ marks: rotated(marks) })],
  ])('is stopped inside the batch too when the record %s', async (_name, change) => {
    const move = await moved()
    const before = snapshot()
    await expect(undoMove(db, { ...move, ...change(move) })).rejects.toSatisfy(isGuardFailure)
    expect(snapshot()).toBe(before)
  })

  it('can be had by moving the other way when messages came since', async () => {
    await moved()
    ARRIVALS.forEach(([, arrive]) => arrive(ASK.to))
    const before = rowsOf(MOVED).map((rows) => rows.length)
    await applyMove(db, (await planMove(db, { ...ASK, from: ASK.to, to: ASK.from })).move)
    expect(rowsOf(MINE).map((rows) => rows.length)).toEqual(before)
    expect(rowsOf(MOVED)).toEqual([[], [], [], []])
  })
})

describe('the command', () => {
  let folder: string
  let said: string[]
  const run = (apply: boolean) => ({
    db,
    ask: ASK,
    record: join(folder, 'record.json'),
    apply,
    log: (line: string) => void said.push(line),
  })
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'move-word-'))
    said = []
  })
  afterEach(() => rmSync(folder, { recursive: true }))

  it('prints and writes nothing, no record either, unless told to', async () => {
    const before = snapshot()
    expect(await moveWord(run(false))).toBe(1)
    expect(snapshot()).toBe(before)
    expect(existsSync(run(false).record)).toBe(false)
    expect(said).toContain('To move from "north" to "northcards": 2 card links, 3 wordings, 8 messages, 3 days counted')
    expect(said).toContain(
      'Marks to work out again: 5. Messages that keep their old mark: 2, of which 1 have no wording',
    )
  })

  it('never prints the person, a shop or the words of a message', async () => {
    await moveWord(run(false))
    expect(said.join('\n')).not.toMatch(/alex|kiosk|cafe|paid|balance/i)
  })

  it('moves, prints the undo, and undoes, each with the counts before and after', async () => {
    const before = snapshot()
    expect(await moveWord(run(true))).toBe(0)
    expect(said).toContain('After "north": 0 card links, 0 wordings, 0 messages, 0 days counted')
    expect(said).toContain('After "northcards": 2 card links, 3 wordings, 8 messages, 3 days counted')
    const after = snapshot()
    expect(await unmoveWord(run(false))).toBe(1)
    expect(snapshot()).toBe(after)
    expect(await unmoveWord(run(true))).toBe(0)
    expect(snapshot()).toBe(before)
  })

  it('has written the record when the move itself fails, and the next run goes on with it', async () => {
    sqlite.exec("CREATE TRIGGER stop BEFORE UPDATE ON capture_events BEGIN SELECT RAISE(ABORT, 'cut'); END")
    await expect(moveWord(run(true))).rejects.toThrow('cut')
    const record = readFileSync(run(true).record, 'utf8')
    sqlite.exec('DROP TRIGGER stop')
    expect(await moveWord(run(true))).toBe(0)
    expect(readFileSync(run(true).record, 'utf8')).toBe(record)
  })

  it.each<[string, (r: ReturnType<typeof run>) => Promise<number>, string[], RegExp]>([
    ['an undo with no record', unmoveWord, [], /no record/],
    ['an undo with a copy’s record', unmoveWord, [JSON.stringify({ kind: 'copy', ...ASK })], /another run/],
    ['the undo of a copy with a move’s record', undoWord, [JSON.stringify({ kind: 'move', ...ASK })], /another run/],
    ['a move over the record of another run', moveWord, ['{}'], /another run/],
  ])('refuses %s', async (_name, act, records, why) => {
    records.forEach((text) => writeFileSync(run(true).record, text))
    const before = snapshot()
    await expect(act(run(true))).rejects.toThrow(why)
    expect(snapshot()).toBe(before)
  })

  it.each([
    ['move', moveWord],
    ['copy', copyWord],
  ])('refuses a %s after a move', async (_name, act) => {
    await moveWord(run(true))
    const before = snapshot()
    await expect(act(run(true))).rejects.toThrow(/already has 2 card links, 3 wordings, 8 messages/)
    expect(snapshot()).toBe(before)
  })
})
