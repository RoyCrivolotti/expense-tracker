/**
 * Two banks of one person and one of another, for proving a move: every column of every moved table holds something. Used by
 * the tests and by hand on a local D1. Every person, bank, shop and number is invented.
 */
import type { DatabaseSync } from 'node:sqlite'
import { shapeId } from '#src/domain/capture/shape.ts'

export const PERSON = 'alex@example.com'
const OTHER = 'sam@example.com'

export type Row = Record<string, string | number | null>

export const insertRow = (
  sqlite: DatabaseSync,
  table: string,
  row: Row,
) =>
  sqlite
    .prepare(
      `INSERT INTO ${table} (${Object.keys(row).join()}) VALUES (${Object.keys(row)
        .map(() => '?')
        .join()})`,
    )
    .run(...Object.values(row))

/** Messages of a bank: the masked words each had, what is still kept of it, and the wording it belongs to. */
export const WORDS = {
  kept: 'card payment paid <N> <C> at corner kiosk with card <D>',
  named: 'card payment paid <N> <C> at example cafe with card <D>',
  learned: 'card payment paid <N> <C> at river market with card <D>',
  nobody: 'card payment paid <N> <C> at with card <D>',
  plain: 'balance your balance is <N> <C>',
  lost: 'card payment paid <N> <C> at forgotten shop with card <D>',
  alone: 'a wording that was dropped <N> <C>',
} as const
export type Message = keyof typeof WORDS | 'unmarked'
const MESSAGES: Array<[id: Message, wording: string | null, kept: Row]> = [
  [
    'kept',
    'buys',
    { body: 'Paid 20,00 EUR at Corner Kiosk with card *4321', merchant_raw: 'Paid 20,00 EUR at Corner' },
  ],
  ['named', 'buys', { outcome: 'added-as-is' }],
  ['learned', 'buys', { outcome: 'edited:type', grouped: 1, amount_minus: 1 }],
  ['nobody', 'buys', { outcome: 'dismissed' }],
  ['plain', 'muted', { slots: '[]', last4: '4321', account_digits: '77' }],
  ['lost', 'buys', { body_excerpt: 'old' }],
  ['alone', null, {}],
  ['unmarked', null, {}],
]

type Insert = (
  table: string,
  row: Row,
) => unknown

async function arrived(
  insert: Insert,
  owner: string,
  source: string,
  tag: string,
  at: number,
  [id, belongs, kept]: (typeof MESSAGES)[number],
): Promise<void> {
  const words = WORDS[id as keyof typeof WORDS] as string | undefined
  insert('capture_events', {
    id: `${id}-${tag}`,
    owner,
    key_id: `key-${tag}`,
    source,
    replay_key: `replay ${id}-${tag}`,
    kind: 'push',
    amount_cents: 2000 + at,
    currency: 'EUR',
    occurred_at: `2026-11-02T1${at}:00:00.000Z`,
    local_date: '2026-11-02',
    offset_minutes: 60,
    received_at: `2026-11-02T1${at}:00:01.000Z`,
    rec_id: `rec-${id}-${tag}`,
    shape_id: words === undefined ? null : await shapeId(source, words),
    template_id: belongs === null ? null : `${belongs}-${tag}`,
    ...kept,
  })
  insert('recommendations', {
    id: `rec-${id}-${tag}`,
    owner,
    occurred_at: `2026-11-02T1${at}:00:00.000Z`,
    local_date: '2026-11-02',
    merchant_raw: id === 'named' ? 'Example Cafe' : null,
    state: id === 'kept' ? 'open' : 'submitted',
    created_at: '2026-11-02',
  })
}

/** One bank of made-up rows, every column of every moved table filled. `n` tells its ids and numbers from another's. */
export async function bank(
  insert: Insert,
  owner: string,
  source: string,
  n: number,
): Promise<void> {
  const tag = `${n}`
  insert('capture_cards', { owner, source, digits_kind: 'card', digits: `432${tag}`, account_id: 70 + n })
  insert('capture_cards', { owner, source, digits_kind: 'account', digits: `551${tag}`, account_id: 80 + n })
  const wording = { owner, source, first_seen: '2026-10-01', last_seen: '2026-11-02' }
  const taught = { seen: 40 + n, accepts: 31, dismissals: 3, dismiss_streak: 2, type: 'expense', type_streak: 2 }
  insert('capture_templates', {
    ...wording,
    ...taught,
    template_id: `buys-${tag}`,
    title: 'card payment',
    skeleton: 'card payment paid <N> <C> at <M> with card <D>',
    merchant_start: 6,
    merchant_end: 7,
    amount_slot: 2,
    amount_mark: 'comma',
    account_id: 90 + n,
  })
  insert('capture_templates', {
    ...wording,
    template_id: `muted-${tag}`,
    title: 'balance',
    skeleton: WORDS.plain,
    seen: 9,
    ignored_at: '2026-10-20',
  })
  const fresh = { ...wording, template_id: `fresh-${tag}`, title: 'hold', skeleton: "hold it's <N>? <C>" }
  insert('capture_templates', fresh)
  for (const [at, message] of MESSAGES.entries()) await arrived(insert, owner, source, tag, at, message)
  insert('capture_counters', { owner, source, day: '2026-11-01', received: 4, unrecognised: 2, malformed: 1 })
  insert('capture_counters', { owner, source, day: '2026-11-02', received: 8 })
  insert('capture_counters', { owner, source, day: '2026-11-03' })
}

/** The person's bank under `word`, their other bank, and another person's bank under the same word. */
export async function madeUpBanks(
  sqlite: DatabaseSync,
  word: string,
): Promise<void> {
  const insert = (
    table: string,
    row: Row,
  ) => insertRow(sqlite, table, row)
  const shop = { amount_cents: -1, description: 'Snacks', last_seen: '2026-11-02' }
  insert('capture_merchants', { owner: PERSON, key: 'river market', ...shop })
  await bank(insert, PERSON, word, 1)
  await bank(insert, PERSON, 'river', 2)
  await bank(insert, OTHER, word, 3)
  insert('capture_counters', { owner: PERSON, source: '-', day: '2026-11-02', malformed: 5 })
}
