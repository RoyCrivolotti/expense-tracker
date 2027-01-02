/**
 * Copies what capture knows under one source word to another word of the same person: the card links and the learned
 * wordings, muted ones included. Nothing already stored is changed, so a shortcut that still sends the old word goes on
 * as before. Messages and counts stay under the old word: nothing reads them for a new payment.
 */
import { createHash } from 'node:crypto'
import { guardSql } from '#functions/_shared/batchGuard.ts'
import { isSourceWord } from '#src/domain/capture/source.ts'

export interface Ask {
  person: string
  from: string
  to: string
}

/** What a copy adds, by the keys of its rows: enough to write it, and to take exactly those rows out again. */
export interface Copy extends Ask {
  kind: 'copy'
  cards: Array<{ kind: string; digits: string }>
  /** The id of each wording under the old word, and the one its copy has. */
  wordings: Array<{ from: string; to: string }>
}

/** Why nothing was done, a line each. */
export class Refused extends Error {
  readonly lines: string[]
  constructor(...lines: string[]) {
    super(lines.join('\n'))
    this.lines = lines
  }
}

/** Every column a copied row keeps. A database with any other set is refused, so no column is left behind unseen. */
const KEPT = {
  capture_cards: ['owner', 'digits_kind', 'digits', 'account_id'],
  capture_templates: [
    'owner',
    'title',
    'skeleton',
    'merchant_start',
    'merchant_end',
    'seen',
    'accepts',
    'dismissals',
    'dismiss_streak',
    'amount_slot',
    'amount_mark',
    'type',
    'account_id',
    'first_seen',
    'last_seen',
    'ignored_at',
    'type_streak',
  ],
} as const
const SET_HERE = { capture_cards: ['source'], capture_templates: ['source', 'template_id'] } as const

const TABLES = { cards: 'capture_cards', wordings: 'capture_templates', messages: 'capture_events' } as const

/** How many rows a person has under a word. `days` are the days something was counted under it. */
export type Counts = Record<keyof typeof TABLES | 'days', number>

const countOf = (table: string) => `(SELECT COUNT(*) FROM ${table} WHERE owner = ? AND source = ?)`

const COUNTS_SQL = `SELECT ${countOf(TABLES.cards)} AS cards, ${countOf(TABLES.wordings)} AS wordings,
  ${countOf(TABLES.messages)} AS messages, ${countOf('capture_counters')} AS days`

export async function countsOf(
  db: D1Database,
  person: string,
  word: string,
): Promise<Counts> {
  const bound = [person, word]
  return (await db
    .prepare(COUNTS_SQL)
    .bind(...bound, ...bound, ...bound, ...bound)
    .first<Counts>())!
}

/** One wording as the print-only run tells it: what it learned, never its words, which are a bank's message. */
export interface WordingLine {
  template_id: string
  seen: number
  accepts: number
  type: string | null
  muted: number
}

const WORDINGS_SQL = `SELECT template_id, seen, accepts, type, ignored_at IS NOT NULL AS muted FROM capture_templates
  WHERE owner = ? AND source = ? ORDER BY template_id`

export const wordingsOf = async (
  db: D1Database,
  person: string,
  word: string,
): Promise<WordingLine[]> => (await db.prepare(WORDINGS_SQL).bind(person, word).all<WordingLine>()).results

/** The id of a wording's copy. Worked out and not drawn, so the print-only run and the copy name the same rows. */
export function copiedId(
  { person, to }: Ask,
  templateId: string,
): string {
  const hex = createHash('sha256').update([person, to, templateId].join('\n')).digest('hex')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join('-')
}

async function assertColumns(
  db: D1Database,
  table: keyof typeof KEPT,
): Promise<void> {
  const { results } = await db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all<{ name: string }>()
  const found = results.map((c) => c.name).sort()
  const known = [...KEPT[table], ...SET_HERE[table]].sort()
  if (found.join() !== known.join())
    throw new Refused(`${table} has other columns than this copies: ${found.join(', ')}`)
}

/** What the new word holds already, so the person who runs this can see what is in the way. */
export async function inTheWay(
  db: D1Database,
  { person, to }: Ask,
  counts: Counts,
): Promise<string[]> {
  const { results } = await db
    .prepare('SELECT digits_kind, digits, account_id FROM capture_cards WHERE owner = ? AND source = ? ORDER BY digits')
    .bind(person, to)
    .all<{ digits_kind: string; digits: string; account_id: number }>()
  return [
    `"${to}" already has ${describe(counts)}:`,
    ...results.map((c) => `  ${c.digits_kind} ending ${c.digits}, account ${c.account_id}`),
    ...(await wordingsOf(db, person, to)).map(wordingLine),
  ]
}

export const describe = (c: Counts) =>
  `${c.cards} card links, ${c.wordings} wordings, ${c.messages} messages, ${c.days} days counted`

export const wordingLine = (w: WordingLine) =>
  `  wording ${w.template_id}: seen ${w.seen}, added ${w.accepts}, type ${w.type ?? 'none'}, ${w.muted ? 'muted' : 'not muted'}`

export const holdsAnything = (counts: Counts) => Object.values(counts).some((n) => n > 0)

export function assertWords({ from, to }: Ask): void {
  if (!isSourceWord(from) || !isSourceWord(to))
    throw new Refused('Both words must be source words: a-z, 0-9 and hyphens')
  if (from === to) throw new Refused('The two words are the same, so there is nothing to do')
}

/** Reads what a copy would add, or refuses. Writes nothing. */
export async function planCopy(
  db: D1Database,
  ask: Ask,
): Promise<Copy> {
  const { person, from, to } = ask
  assertWords(ask)
  await assertColumns(db, 'capture_cards')
  await assertColumns(db, 'capture_templates')
  const there = await countsOf(db, person, to)
  if (holdsAnything(there)) throw new Refused(...(await inTheWay(db, ask, there)))
  const { results: cards } = await db
    .prepare('SELECT digits_kind AS kind, digits FROM capture_cards WHERE owner = ? AND source = ? ORDER BY 1, 2')
    .bind(person, from)
    .all<{ kind: string; digits: string }>()
  const wordings = (await wordingsOf(db, person, from)).map(({ template_id: id }) => ({
    from: id,
    to: copiedId(ask, id),
  }))
  if (cards.length + wordings.length === 0) throw new Refused(`This person has nothing to copy under "${from}"`)
  return { kind: 'copy', ...ask, cards, wordings }
}

const CARD_KEPT = KEPT.capture_cards.join(', ')
const WORDING_KEPT = KEPT.capture_templates.join(', ')
const NONE = (table: string) => `${countOf(table)} = 0`
const HOLDS = `${countOf(TABLES.cards)} = ? AND ${countOf(TABLES.wordings)} = ?`

/**
 * Adds the rows in one batch, which D1 runs as one transaction. The guards are in the batch, so a message that arrives
 * under the new word after the plan was read, or a wording the old word gained or lost since, writes nothing at all.
 */
export async function applyCopy(
  db: D1Database,
  { person, from, to, cards, wordings }: Copy,
): Promise<void> {
  const source = [person, from]
  const target = [person, to]
  const holds = (word: string[]) => db.prepare(guardSql(HOLDS)).bind(...word, cards.length, ...word, wordings.length)
  const empty = [TABLES.cards, TABLES.wordings, TABLES.messages, 'capture_counters'].map(NONE).join(' AND ')
  await db.batch([
    db.prepare(guardSql(empty)).bind(...target, ...target, ...target, ...target),
    holds(source),
    db
      .prepare(
        `INSERT INTO capture_cards (source, ${CARD_KEPT}) SELECT ?, ${CARD_KEPT} FROM capture_cards WHERE owner = ? AND source = ?`,
      )
      .bind(to, ...source),
    ...wordings.map((w) =>
      db
        .prepare(
          `INSERT INTO capture_templates (source, template_id, ${WORDING_KEPT}) SELECT ?, ?, ${WORDING_KEPT} FROM capture_templates WHERE owner = ? AND source = ? AND template_id = ?`,
        )
        .bind(to, w.to, ...source, w.from),
    ),
    holds(target),
  ])
}

/**
 * Takes out exactly the rows a copy added, in one batch. A payment that came in under the new word since stays, and so
 * does a wording or a card the person taught there: only what the copy added is named.
 */
export async function undoCopy(
  db: D1Database,
  { person, to, cards, wordings }: Copy,
): Promise<void> {
  await db.batch([
    ...cards.map((c) =>
      db
        .prepare('DELETE FROM capture_cards WHERE owner = ? AND source = ? AND digits_kind = ? AND digits = ?')
        .bind(person, to, c.kind, c.digits),
    ),
    ...wordings.map((w) =>
      db
        .prepare('DELETE FROM capture_templates WHERE owner = ? AND source = ? AND template_id = ?')
        .bind(person, to, w.to),
    ),
  ])
}
