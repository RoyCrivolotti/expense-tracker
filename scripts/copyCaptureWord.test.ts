// @vitest-environment node
// The one-off copy of a capture source word, against a database built from the real migrations. What a phone's messages
// become after it is in workers/capture/src/copiedWord.test.ts. Every person, bank, shop and number is invented.
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isGuardFailure } from '#functions/_shared/batchGuard.ts'
import { RECOMMENDATION_ID_PATTERN } from '#src/domain/application/recommendationService.ts'
import { migratedDatabase, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { copyWord, rowsWritten, undoWord } from './copy-capture-word'
import { Refused, applyCopy, copiedId, planCopy, undoCopy, type Ask } from './copyCaptureWord/copy'

const PERSON = 'alex@example.com'
const OTHER = 'sam@example.com'
const ASK: Ask = { person: PERSON, from: 'north', to: 'northcards' }
const TABLES = ['capture_cards', 'capture_templates', 'capture_events', 'capture_counters', 'recommendations'] as const

let sqlite: DatabaseSync
let db: D1Database

const all = (sql: string) => sqlite.prepare(sql).all() as Array<Record<string, unknown>>
const ORDER: Record<string, string> = { capture_cards: 'digits', capture_templates: 'title', capture_events: 'id' }
/** Every row capture holds, as text that two moments can be compared by. */
const snapshot = () => JSON.stringify(TABLES.map((t) => [t, all(`SELECT * FROM ${t} ORDER BY rowid`)]))
const under = (
  table: string,
  word: string,
) => all(`SELECT * FROM ${table} WHERE owner = '${PERSON}' AND source = '${word}' ORDER BY ${ORDER[table]}`)
/** What a copy must not change of a row: everything but the word and the wording's id. */
const kept = ({ source: _word, template_id: _id, ...rest }: Record<string, unknown>) => rest

function card(
  owner: string,
  word: string,
  digits: string,
  account: number,
  kind = 'card',
): void {
  sqlite.prepare('INSERT INTO capture_cards VALUES (?, ?, ?, ?, ?)').run(owner, word, kind, digits, account)
}

interface Learned {
  seen: number
  accepts: number
  type: string | null
  streak: number
  slot: number | null
  mark: string | null
  run: number | null
  account: number | null
  mutedAt: string | null
}
const PLAIN: Learned = {
  seen: 1,
  accepts: 0,
  type: null,
  streak: 0,
  slot: null,
  mark: null,
  run: null,
  account: null,
  mutedAt: null,
}

function wording(
  owner: string,
  word: string,
  id: string,
  learned: Partial<Learned>,
): void {
  const l = { ...PLAIN, ...learned }
  sqlite
    .prepare(
      `INSERT INTO capture_templates (owner, template_id, source, title, skeleton, merchant_start, merchant_end, seen, accepts,
       dismissals, dismiss_streak, amount_slot, amount_mark, type, account_id, first_seen, last_seen, ignored_at, type_streak)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 2, 1, ?, ?, ?, ?, '2026-10-01', '2026-11-02', ?, ?)`,
    )
    .run(
      owner,
      id,
      word,
      `title of ${id}`,
      `it's ${id}? <N> <C>`,
      l.run,
      l.run === null ? null : l.run + 1,
      l.seen,
      l.accepts,
      l.slot,
      l.mark,
      l.type,
      l.account,
      l.mutedAt,
      l.streak,
    )
}

function message(
  word: string,
  id: string,
): void {
  sqlite
    .prepare(
      `INSERT INTO capture_events (id, owner, key_id, source, replay_key, kind, occurred_at, local_date, offset_minutes, received_at)
       VALUES (?, ?, 'key', ?, ?, 'push', '2026-11-02T10:00:00.000Z', '2026-11-02', 60, '2026-11-02T10:00:00.000Z')`,
    )
    .run(id, PERSON, word, `replay ${id}`)
}

const counted = (word: string) =>
  sqlite.prepare("INSERT INTO capture_counters (owner, source, day) VALUES (?, ?, '2026-11-02')").run(PERSON, word)

/** Two banks of one person, and another person with the same word, each with something of its own. */
function seed(): void {
  card(PERSON, 'north', '4321', 7)
  card(PERSON, 'north', '5512', 8, 'account')
  card(PERSON, 'river', '4321', 9)
  card(OTHER, 'north', '4321', 70)
  const buys = { seen: 40, accepts: 31, type: 'expense', streak: 2, slot: 4, mark: 'comma', run: 6 }
  wording(PERSON, 'north', 'buys', buys)
  wording(PERSON, 'north', 'refunds', { seen: 3, accepts: 2, type: 'refund', streak: 1, slot: 2, mark: 'dot' })
  wording(PERSON, 'north', 'no-card', { accepts: 1, type: 'income', account: 8 })
  wording(PERSON, 'north', 'muted', { seen: 9, mutedAt: '2026-10-20T10:00:00.000Z' })
  wording(PERSON, 'river', 'river-buys', { accepts: 5, type: 'expense' })
  wording(OTHER, 'north', 'sams', { accepts: 2, type: 'expense' })
  message('north', 'm1')
  counted('north')
  counted('river')
}

beforeEach(() => {
  sqlite = migratedDatabase()
  db = sqliteD1(sqlite)
})

describe('a copy', () => {
  beforeEach(seed)

  it.each(['capture_cards', 'capture_templates'])(
    'gives the new word every row of %s, the same but for its name',
    async (table) => {
      await applyCopy(db, await planCopy(db, ASK))
      expect(under(table, 'northcards').map(kept)).toEqual(under(table, 'north').map(kept))
    },
  )

  it('adds only that: every row there was stays as it was', async () => {
    const before = snapshot()
    await applyCopy(db, await planCopy(db, ASK))
    sqlite.exec(
      "DELETE FROM capture_cards WHERE source = 'northcards'; DELETE FROM capture_templates WHERE source = 'northcards'",
    )
    expect(snapshot()).toBe(before)
  })

  it('names a wording’s copy by the same id each time, one the routes take', async () => {
    const ids = (await planCopy(db, ASK)).wordings.map((w) => w.to)
    expect((await planCopy(db, ASK)).wordings.map((w) => w.to)).toEqual(ids)
    expect(new Set(ids).size).toBe(4)
    expect(ids.every((id) => RECOMMENDATION_ID_PATTERN.test(id))).toBe(true)
  })

  it.each([
    ['another person', { ...ASK, person: OTHER }],
    ['another new word', { ...ASK, to: 'northbank' }],
  ])('gives %s other ids', (_name, ask) => {
    expect(copiedId(ask, 'buys')).not.toBe(copiedId(ASK, 'buys'))
  })
})

describe('a copy is refused', () => {
  beforeEach(seed)

  it.each<[string, () => unknown, RegExp]>([
    [
      'a card link',
      () => card(PERSON, 'northcards', '9876', 7),
      /1 card links, 0 wordings.*\n.*card ending 9876, account 7/,
    ],
    [
      'a wording',
      () => wording(PERSON, 'northcards', 'new', { seen: 2 }),
      /1 wordings.*\n.*wording new: seen 2, added 0/,
    ],
    ['a message', () => message('northcards', 'm2'), /1 messages/],
    ['a counted day', () => counted('northcards'), /1 days counted/],
  ])('when the new word already has %s, and says so', async (_name, put, said) => {
    put()
    const before = snapshot()
    await expect(planCopy(db, ASK)).rejects.toThrow(said)
    expect(snapshot()).toBe(before)
  })

  it.each<[string, Partial<Ask>, RegExp]>([
    ['the same word twice', { to: 'north' }, /are the same/],
    ['a new word that is no source word', { to: 'North Cards' }, /must be source words/],
    ['an old word that is no source word', { from: "north' OR 1=1" }, /must be source words/],
    ['an old word with nothing under it', { from: 'south' }, /nothing to copy/],
    ['a person with nothing', { person: 'nobody@example.com' }, /nothing to copy/],
  ])('for %s', async (_name, over, said) => {
    const refused = await planCopy(db, { ...ASK, ...over }).catch((e: unknown) => e)
    expect(refused).toBeInstanceOf(Refused)
    expect(String(refused)).toMatch(said)
  })

  it.each(['capture_cards', 'capture_templates'])('when %s has a column it does not know', async (table) => {
    sqlite.exec(`ALTER TABLE ${table} ADD COLUMN later TEXT`)
    await expect(planCopy(db, ASK)).rejects.toThrow(/other columns.*later/)
  })

  it('not because another person holds the new word', async () => {
    card(OTHER, 'northcards', '1111', 70)
    await expect(planCopy(db, ASK)).resolves.toMatchObject(ASK)
  })
})

describe('a copy writes all of it or nothing', () => {
  beforeEach(seed)

  const fails = (when: string) => () => sqlite.exec(`CREATE TRIGGER stop ${when} BEGIN SELECT RAISE(ABORT, 'cut'); END`)

  it.each<[string, () => unknown]>([
    ['the first insert fails', fails('BEFORE INSERT ON capture_cards')],
    ['the cards are in and the first wording fails', fails('BEFORE INSERT ON capture_templates')],
    [
      'the cards are in and the last wording fails',
      fails("BEFORE INSERT ON capture_templates WHEN NEW.skeleton LIKE '%refunds%'"),
    ],
  ])('when %s', async (_name, arrange) => {
    const copy = await planCopy(db, ASK)
    arrange()
    const before = snapshot()
    await expect(applyCopy(db, copy)).rejects.toThrow('cut')
    expect(snapshot()).toBe(before)
  })

  it.each<[string, () => unknown]>([
    ['a message arrives under the new word', () => message('northcards', 'm2')],
    ['something is counted under the new word', () => counted('northcards')],
    ['a card is linked under the new word', () => card(PERSON, 'northcards', '9876', 7)],
    ['the old word learns a wording', () => wording(PERSON, 'north', 'later', {})],
    ['the old word loses a card', () => sqlite.exec("DELETE FROM capture_cards WHERE digits = '5512'")],
    [
      'one wording of the old word takes the place of another',
      () => sqlite.exec("UPDATE capture_templates SET template_id = 'other' WHERE template_id = 'buys'"),
    ],
  ])('when %s after the plan was read', async (_name, meanwhile) => {
    const copy = await planCopy(db, ASK)
    meanwhile()
    const before = snapshot()
    const error = await applyCopy(db, copy).catch((e: unknown) => e)
    expect(isGuardFailure(error)).toBe(true)
    expect(snapshot()).toBe(before)
  })
})

describe('an undo', () => {
  beforeEach(seed)

  it('leaves every row as it was before the copy', async () => {
    const before = snapshot()
    const copy = await planCopy(db, ASK)
    await applyCopy(db, copy)
    expect(snapshot()).not.toBe(before)
    await undoCopy(db, copy)
    expect(snapshot()).toBe(before)
  })

  it('leaves what came under the new word since', async () => {
    const copy = await planCopy(db, ASK)
    await applyCopy(db, copy)
    card(PERSON, 'northcards', '9876', 7)
    wording(PERSON, 'northcards', 'new', {})
    message('northcards', 'm2')
    await undoCopy(db, copy)
    expect(under('capture_cards', 'northcards').map((c) => c.digits)).toEqual(['9876'])
    expect(under('capture_templates', 'northcards').map((t) => t.template_id)).toEqual(['new'])
    expect(under('capture_events', 'northcards')).toHaveLength(1)
  })

  it('takes out all of it or nothing', async () => {
    const copy = await planCopy(db, ASK)
    await applyCopy(db, copy)
    sqlite.exec("CREATE TRIGGER stop BEFORE DELETE ON capture_templates BEGIN SELECT RAISE(ABORT, 'cut'); END")
    const before = snapshot()
    await expect(undoCopy(db, copy)).rejects.toThrow('cut')
    expect(snapshot()).toBe(before)
  })
})

describe('the rows the database says it wrote', () => {
  it.each([
    ['none', [{ meta: { rows_written: 0 } }, { meta: { rows_written: 0 } }], 'rows_written: 0'],
    ['some', [{ meta: { rows_written: 0 } }, { meta: { rows_written: 9 } }], 'rows_written: 9'],
    ['one answer that does not say', [{ meta: { rows_written: 0 } }, { meta: {} }], 'rows_written: not reported'],
    ['no answer', [], 'rows_written: not reported'],
  ])('%s', (_, answers, line) => {
    expect(rowsWritten(answers)).toBe(line)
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
    seed()
    folder = mkdtempSync(join(tmpdir(), 'copy-word-'))
    said = []
  })
  afterEach(() => rmSync(folder, { recursive: true }))

  it('prints and writes nothing, no record either, unless told to', async () => {
    const before = snapshot()
    expect(await copyWord(run(false))).toBe(1)
    expect(snapshot()).toBe(before)
    expect(existsSync(run(false).record)).toBe(false)
    expect(said.join('\n')).toContain('To add under "northcards": 2 card links and 4 wordings')
    expect(said.at(-1)).toBe('Nothing written. Add --apply to add them.')
  })

  it('never prints the person or the words of a message', async () => {
    await copyWord(run(false))
    expect(said.join('\n')).not.toMatch(/alex|title of|it's/)
  })

  it('copies, prints the undo, and undoes, each with the counts before and after', async () => {
    const before = snapshot()
    expect(await copyWord(run(true))).toBe(0)
    expect(said).toContain('Now "northcards": 0 card links, 0 wordings, 0 messages, 0 days counted')
    expect(said).toContain('After "northcards": 2 card links, 4 wordings, 0 messages, 0 days counted')
    expect(said).toContain('After "north": 2 card links, 4 wordings, 1 messages, 1 days counted')
    const copied = snapshot()
    expect(await undoWord(run(false))).toBe(1)
    expect(snapshot()).toBe(copied)
    expect(await undoWord(run(true))).toBe(0)
    expect(snapshot()).toBe(before)
  })

  it('refuses a second copy', async () => {
    await copyWord(run(true))
    const before = snapshot()
    await expect(copyWord(run(true))).rejects.toThrow(/already has 2 card links, 4 wordings/)
    expect(snapshot()).toBe(before)
  })

  it.each<[string, (r: ReturnType<typeof run>) => Promise<number>, string | null, RegExp]>([
    ['an undo with no record', undoWord, null, /no record/],
    ['an undo with the record of another copy', undoWord, '{"person":"sam@example.com"}', /another copy/],
    ['a copy over the record of another', copyWord, '{"person":"sam@example.com"}', /another copy/],
  ])('refuses %s', async (_name, act, text, said) => {
    const files = [text].filter((t) => t !== null)
    files.forEach((t) => writeFileSync(run(true).record, t))
    const before = snapshot()
    await expect(act(run(true))).rejects.toThrow(said)
    expect(snapshot()).toBe(before)
  })
})
