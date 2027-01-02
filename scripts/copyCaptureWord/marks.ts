/**
 * The mark of a message (`shape_id`) is a hash of the source word and the message's masked words. It tells whether two
 * messages are worded alike, so after a move it has to be what the Worker would write under the new word.
 */
import { readPush } from '#src/domain/capture/readPush.ts'
import { WILDCARD, shapeId } from '#src/domain/capture/shape.ts'
import type { Ask } from './copy'

/** Each old mark with its new one. */
export type Marks = Record<string, string>

/** Messages whose mark could not be worked out again, and how many of those have no wording either. */
export interface LeftAsIs {
  messages: number
  noWording: number
}

const SHOPS_SQL = `SELECT merchant_raw AS shop FROM capture_events WHERE owner = ? AND source = ? AND merchant_raw IS NOT NULL
UNION SELECT r.merchant_raw FROM recommendations r JOIN capture_events e ON e.owner = r.owner AND e.rec_id = r.id
  WHERE e.owner = ? AND e.source = ? AND r.merchant_raw IS NOT NULL
UNION SELECT key FROM capture_merchants WHERE owner = ?`

/**
 * The masked words a message of this word may have had. They are not stored: a wording has them with the shop taken out,
 * and a message keeps its own text only for a while. Each one is a guess that its old mark proves or not.
 */
async function guesses(
  db: D1Database,
  { person, from }: Ask,
): Promise<Set<string>> {
  const bound = [person, from]
  const { results: wordings } = await db
    .prepare('SELECT title, skeleton FROM capture_templates WHERE owner = ? AND source = ?')
    .bind(...bound)
    .all<{ title: string; skeleton: string }>()
  const { results: bodies } = await db
    .prepare('SELECT DISTINCT body FROM capture_events WHERE owner = ? AND source = ? AND body IS NOT NULL')
    .bind(...bound)
    .all<{ body: string }>()
  const { results: shops } = await db
    .prepare(SHOPS_SQL)
    .bind(...bound, ...bound, person)
    .all<{ shop: string }>()
  const masked = (text: string) => readPush('', text).skeleton
  const join = (...parts: string[]) => parts.filter((part) => part !== '').join(' ')
  const named = ['', ...shops.map((s) => masked(s.shop))]
  const filled = (skeleton: string) =>
    named.map((shop) => join(...skeleton.split(' ').map((token) => (token === WILDCARD ? shop : token))))
  return new Set([
    ...wordings.flatMap((w) => [w.skeleton, ...filled(w.skeleton)]),
    ...wordings.flatMap((w) => bodies.map((b) => join(w.title, masked(b.body)))),
  ])
}

const MARKS_SQL = `SELECT e.shape_id AS mark, COUNT(*) AS messages, SUM(t.template_id IS NULL) AS noWording
  FROM capture_events e LEFT JOIN capture_templates t ON t.owner = e.owner AND t.template_id = e.template_id
  WHERE e.owner = ? AND e.source = ? AND e.shape_id IS NOT NULL GROUP BY 1 ORDER BY 1`

/** The new mark of every old one that can be worked out, and how many messages keep theirs. */
export async function newMarks(
  db: D1Database,
  ask: Ask,
): Promise<{ marks: Marks; left: LeftAsIs }> {
  const known = new Map<string, string>()
  for (const words of await guesses(db, ask)) known.set(await shapeId(ask.from, words), await shapeId(ask.to, words))
  const { results } = await db.prepare(MARKS_SQL).bind(ask.person, ask.from).all<LeftAsIs & { mark: string }>()
  const left = results.filter((r) => !known.has(r.mark))
  const sum = (key: keyof LeftAsIs) => left.reduce((total, r) => total + r[key], 0)
  return {
    marks: Object.fromEntries(results.flatMap(({ mark }) => (known.has(mark) ? [[mark, known.get(mark)!]] : []))),
    left: { messages: sum('messages'), noWording: sum('noWording') },
  }
}
