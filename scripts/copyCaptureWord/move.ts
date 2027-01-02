/**
 * Moves everything a person has under one source word to another: card links, wordings, messages and daily counts. The
 * mark a message keeps of its wording (`shape_id`) has the word mixed in, so it is worked out again for the new one.
 *
 * `replay_key` has the word mixed in too, under a secret only the Worker holds, and stays as it is. It is compared with
 * the key of a message that arrives, to drop one sent twice. A message under the new word never has an old key, so none
 * is dropped by mistake; an old notification sent a second time would be stored a second time, as it would be under any
 * new word.
 */
import { guardSql } from '#functions/_shared/batchGuard.ts'
import { Refused, assertWords, countsOf, describe, holdsAnything, inTheWay, type Ask } from './copy'
import { newMarks, type LeftAsIs, type Marks } from './marks'

/**
 * What tells a row apart under one word, in text. A day's key holds its counts, so an arrival changes it. A message's key
 * holds its mark, so a move and its undo are checked for every mark and not only for every row.
 */
const KEYS = {
  capture_cards: "digits_kind || ' ' || digits",
  capture_templates: 'template_id',
  capture_events: "id || ' ' || COALESCE(shape_id, '-')",
  capture_counters: "day || ' ' || received || ' ' || unrecognised || ' ' || malformed",
} as const
type Table = keyof typeof KEYS
export const MOVED_TABLES = Object.keys(KEYS) as Table[]

const NAMED: Record<Table, string> = {
  capture_cards: 'card',
  capture_templates: 'wording',
  capture_events: 'message (id, mark)',
  capture_counters: 'day (received, unread, unreadable)',
}

/** What a move moves, by the keys its rows have before it, and each old mark with its new one: enough to do it and to reverse it. */
export interface Move extends Ask {
  kind: 'move'
  rows: Record<Table, string[]>
  marks: Marks
}

async function rowsUnder(
  db: D1Database,
  person: string,
  word: string,
): Promise<Move['rows']> {
  const keysOf = async (table: Table) =>
    (
      await db
        .prepare(`SELECT ${KEYS[table]} AS key FROM ${table} WHERE owner = ? AND source = ? ORDER BY 1`)
        .bind(person, word)
        .all<{ key: string }>()
    ).results.map((r) => r.key)
  const read = {} as Move['rows']
  for (const table of MOVED_TABLES) read[table] = await keysOf(table)
  return read
}

/** Reads what a move would move, or refuses. Writes nothing. */
export async function planMove(
  db: D1Database,
  ask: Ask,
): Promise<{ move: Move; left: LeftAsIs }> {
  assertWords(ask)
  const there = await countsOf(db, ask.person, ask.to)
  if (holdsAnything(there)) throw new Refused(...(await inTheWay(db, ask, there)))
  const rows = await rowsUnder(db, ask.person, ask.from)
  if (MOVED_TABLES.every((table) => rows[table].length === 0))
    throw new Refused(`This person has nothing to move under "${ask.from}"`)
  const { marks, left } = await newMarks(db, ask)
  return { move: { kind: 'move', ...ask, rows, marks }, left }
}

/** The move that puts everything back where it was, each mark included. */
export const reversed = (move: Move): Move => ({
  ...move,
  from: move.to,
  to: move.from,
  rows: keysAfter(move),
  marks: Object.fromEntries(Object.entries(move.marks).map(([old, made]) => [made, old])),
})

/** The keys the rows have once moved: a message's has its new mark. */
const keysAfter = ({ rows, marks }: Move): Move['rows'] => ({
  ...rows,
  capture_events: rows.capture_events.map((key) => {
    const [id, mark] = key.split(' ') as [string, string]
    return `${id} ${marks[mark] ?? mark}`
  }),
})

const isWhole = ({ rows, marks }: Partial<Move>) =>
  typeof marks === 'object' && MOVED_TABLES.every((table) => Array.isArray(rows?.[table]))

/**
 * Refuses an undo unless the old word is still empty and the new one holds the rows the record gives and no others, each
 * message with the mark the record says it was given. A record that is short of a mark is no record of this move.
 */
export async function assertUndoable(
  db: D1Database,
  move: Move,
): Promise<void> {
  if (!isWhole(move)) throw new Refused('The record is not whole, so nothing can be undone from it')
  const old = await countsOf(db, move.person, move.from)
  if (holdsAnything(old)) throw new Refused(...(await inTheWay(db, { ...move, to: move.from }, old)))
  const now = await rowsUnder(db, move.person, move.to)
  const then = keysAfter(move)
  const lines = MOVED_TABLES.flatMap((table) => [
    ...now[table].filter((key) => !then[table].includes(key)).map((key) => `  new ${NAMED[table]}: ${key}`),
    ...then[table].filter((key) => !now[table].includes(key)).map((key) => `  gone ${NAMED[table]}: ${key}`),
  ])
  if (lines.length > 0) throw new Refused(`"${move.to}" is not as the record says, so it cannot be undone:`, ...lines)
}

interface Bound {
  sql: string
  values: Array<string | number>
}
const all = (conditions: Bound[]): Bound => ({
  sql: conditions.map((c) => c.sql).join(' AND '),
  values: conditions.flatMap((c) => c.values),
})
const under = (
  table: Table,
  person: string,
  word: string,
): Bound => ({ sql: `SELECT COUNT(*) FROM ${table} WHERE owner = ? AND source = ?`, values: [person, word] })

const nothingUnder = (
  person: string,
  word: string,
): Bound =>
  all(
    MOVED_TABLES.map((table) => {
      const count = under(table, person, word)
      return { sql: `(${count.sql}) = 0`, values: count.values }
    }),
  )

/** Whether a word holds these rows and no others. */
const exactlyUnder = (
  person: string,
  word: string,
  rows: Move['rows'],
): Bound =>
  all(
    MOVED_TABLES.map((table) => {
      const count = under(table, person, word)
      const n = rows[table].length
      return {
        sql: `(${count.sql}) = ? AND (${count.sql} AND ${KEYS[table]} IN (SELECT value FROM json_each(?))) = ?`,
        values: [...count.values, n, ...count.values, JSON.stringify(rows[table]), n],
      }
    }),
  )

const NEW_MARK = `COALESCE(json_extract(?, '$."' || shape_id || '"'), shape_id)`

/**
 * The statements of a move, in the one batch that D1 runs as one transaction. It is checked there before the first row
 * changes and after the last, so a message that arrived since the plan was read, or a row that stayed behind, undoes it all.
 */
export function moveStatements(
  db: D1Database,
  move: Move,
): D1PreparedStatement[] {
  const { person, from, to, marks } = move
  const guard = ({ sql, values }: Bound) => db.prepare(guardSql(sql)).bind(...values)
  const word = (table: Table) =>
    db.prepare(`UPDATE ${table} SET source = ? WHERE owner = ? AND source = ?`).bind(to, person, from)
  return [
    guard(nothingUnder(person, to)),
    guard(exactlyUnder(person, from, move.rows)),
    word('capture_cards'),
    word('capture_templates'),
    word('capture_counters'),
    db
      .prepare(`UPDATE capture_events SET source = ?, shape_id = ${NEW_MARK} WHERE owner = ? AND source = ?`)
      .bind(to, JSON.stringify(marks), person, from),
    guard(nothingUnder(person, from)),
    guard(exactlyUnder(person, to, keysAfter(move))),
    guard({
      sql: `(${under('capture_events', person, to).sql} AND shape_id IN (SELECT value FROM json_each(?))) = 0`,
      values: [person, to, JSON.stringify(Object.keys(marks))],
    }),
  ]
}

export const applyMove = async (
  db: D1Database,
  move: Move,
): Promise<void> => void (await db.batch(moveStatements(db, move)))

export const undoMove = (
  db: D1Database,
  move: Move,
): Promise<void> => applyMove(db, reversed(move))

export const moveSizes = ({ rows }: Move) =>
  describe({
    cards: rows.capture_cards.length,
    wordings: rows.capture_templates.length,
    messages: rows.capture_events.length,
    days: rows.capture_counters.length,
  })
