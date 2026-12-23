// @vitest-environment node
// The daily clean-up of capture over the real migrations, row by row. What the list, learning and the other readers make of
// the result is in `functions/api/recommendations/oldText.integration.test.ts`. People, shops and amounts are invented.
import type { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import { migratedDatabase, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { BLANK_OLD_TEXT_SQL, CLEAR_DECIDED_NUMBERS_SQL } from './capture/captureSweepSql'
import { clearOldCaptureText } from './captureSweep'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
/** Written out, not taken from the code: the privacy policy names it. */
const KEEP = 60 * DAY
/** When the cron runs, 04:00 UTC. */
const RUN = new Date('2027-05-01T04:00:00.000Z')
const ago = (
  ms: number,
  from = RUN,
) => new Date(from.getTime() - ms).toISOString()

const ALEX = 'alex@example.com'
const SAM = 'sam@example.com'

let sqlite: DatabaseSync
let db: D1Database
let n = 0

type Row = Record<string, string | number | null>
const event = (id: string) => sqlite.prepare('SELECT * FROM capture_events WHERE id = ?').get(id) as Row
const rec = (id: string) => sqlite.prepare('SELECT * FROM recommendations WHERE id = ?').get(id) as Row
const textOf = (id: string) => {
  const { body, body_excerpt, merchant_raw } = event(id)
  return { body, body_excerpt, merchant_raw }
}
const numbersOf = (id: string) => {
  const { slots, last4, account_digits } = event(id)
  return { slots, last4, account_digits }
}
/** Every table's rows, to show what a run changed and what it left alone. */
const everything = () => {
  const tables = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>
  return Object.fromEntries(tables.map(({ name }) => [name, sqlite.prepare(`SELECT * FROM "${name}"`).all()]))
}
const sweep = (
  now = RUN,
  max?: number,
) => clearOldCaptureText(db, now, max)

const CARD = 'Compra de 23,40 EUR en Panaderia Lunar con tu tarjeta *4821'
const TRANSFER = 'Has recibido 120,00 EUR de Lucia Inventada. Concepto: cena'
const LOW_BALANCE = 'Te quedan 41,07 EUR en tu cuenta **0042'
const SLOTS = '[{"kind":"number","index":0,"value":"23,40","currency":"EUR"},{"kind":"masked-digits","index":1}]'

interface Payment {
  owner?: string
  /** The payment's description: the shop's name, the start of the message, or anything the person left. */
  description?: string | null
  state?: 'open' | 'submitted' | 'dismissed'
  decidedAt?: string | null
  amountCents?: number
}
interface Push {
  receivedAt: string
  body?: string | null
  /** The column an older Worker wrote instead of `body`. */
  excerpt?: string | null
  /** The event's copy of the description. */
  copy?: string | null
  slots?: string | null
  last4?: string | null
  accountDigits?: string | null
}

const bodyOf = (push: Push) => (push.body === undefined ? CARD : push.body)

/** A payment and its pushes, written as the Worker and the routes leave them. Returns the ids. */
function pay(
  payment: Payment,
  ...pushes: Push[]
): { rec: string; events: string[] } {
  const id = `rec-${++n}`
  const owner = payment.owner ?? ALEX
  const first = pushes[0]?.receivedAt ?? ago(KEEP)
  sqlite
    .prepare(
      `INSERT INTO recommendations (id, owner, amount_cents, currency, occurred_at, local_date, merchant_raw, state, created_at, decided_at)
       VALUES (?, ?, ?, 'EUR', ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      owner,
      payment.amountCents ?? 2340,
      first,
      first.slice(0, 10),
      payment.description === undefined ? CARD : payment.description,
      payment.state ?? 'open',
      first,
      payment.decidedAt ?? (payment.state && payment.state !== 'open' ? ago(2 * DAY) : null),
    )
  const events = pushes.map((push, i) => {
    const eid = `${id}-e${i}`
    sqlite
      .prepare(
        `INSERT INTO capture_events (id, owner, key_id, source, replay_key, kind, amount_cents, currency, merchant_raw, last4,
           account_digits, occurred_at, local_date, offset_minutes, received_at, rec_id, body, body_excerpt, slots, grouped)
         VALUES (?, ?, 'key-1', 'mybank', ?, 'push', 2340, 'EUR', ?, ?, ?, ?, ?, 60, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        eid,
        owner,
        `replay-${eid}`,
        push.copy === undefined ? (bodyOf(push)?.slice(0, 200) ?? null) : push.copy,
        push.last4 === undefined ? '4821' : push.last4,
        push.accountDigits ?? null,
        push.receivedAt,
        push.receivedAt.slice(0, 10),
        push.receivedAt,
        id,
        bodyOf(push),
        push.excerpt ?? null,
        push.slots === undefined ? SLOTS : push.slots,
        i > 0 ? 1 : 0,
      )
    return eid
  })
  return { rec: id, events }
}

beforeEach(() => {
  sqlite = migratedDatabase()
  db = sqliteD1(sqlite)
  n = 0
})

describe('the text of a payment still waiting', () => {
  it.each([
    ['59 days', 59 * DAY, false],
    ['60 days to the millisecond', KEEP, false],
    ['a millisecond over 60 days', KEEP + 1, true],
    ['61 days', 61 * DAY, true],
    ['the midnight before the 60th day (UTC)', KEEP + 4 * HOUR + 1, true],
    ['the midnight after it', KEEP - 20 * HOUR, false],
  ])('after %s: goes only once they are over', async (_age, age, gone) => {
    const { rec: id, events } = pay({ description: CARD }, { receivedAt: ago(age) })
    await sweep()
    expect(textOf(events[0]!)).toEqual(
      gone
        ? { body: null, body_excerpt: null, merchant_raw: null }
        : {
            body: CARD,
            body_excerpt: null,
            merchant_raw: CARD,
          },
    )
    expect(rec(id).merchant_raw).toBe(gone ? null : CARD)
  })

  it('keeps its amount, its day, its state and its numbers, which the list still needs', async () => {
    const { rec: id, events } = pay({ description: CARD }, { receivedAt: ago(70 * DAY) })
    const before = rec(id)
    await sweep()
    expect(rec(id)).toEqual({ ...before, merchant_raw: null })
    expect(numbersOf(events[0]!)).toEqual({ slots: SLOTS, last4: '4821', account_digits: null })
  })

  const LONG = `${'Compra en el mercado del barrio '.repeat(8)}por 12,50 EUR`
  it.each([
    ['a shop’s name the wording found', 'Panaderia Lunar', CARD, 'Panaderia Lunar'],
    ['a name no push holds, which the person may have left', 'Something Else', CARD, 'Something Else'],
    ['the start of a message longer than 200 characters', LONG.slice(0, 200), LONG, null],
    ['the whole message, naming a person', TRANSFER, TRANSFER, null],
    [
      'a message whose amount is only in the title',
      'Panaderia Lunar. Saldo 1834,20',
      'Panaderia Lunar. Saldo 1834,20',
      null,
    ],
    ['a message that is nothing but the shop’s name', 'Panaderia Lunar', 'Panaderia Lunar', null],
  ])('with %s as its description', async (_what, description, body, kept) => {
    const { rec: id } = pay({ description }, { receivedAt: ago(61 * DAY), body })
    await sweep()
    expect(rec(id).merchant_raw).toBe(kept)
  })

  it('keeps a low-balance message’s balance as its amount, and forgets the message', async () => {
    const { rec: id, events } = pay(
      { description: LOW_BALANCE, amountCents: 4107 },
      { receivedAt: ago(61 * DAY), body: LOW_BALANCE },
    )
    await sweep()
    expect([rec(id).amount_cents, rec(id).merchant_raw, event(events[0]!).body]).toEqual([4107, null, null])
  })

  it('of an older Worker, which kept an excerpt and no body', async () => {
    const { rec: id, events } = pay(
      { description: TRANSFER },
      { receivedAt: ago(61 * DAY), body: null, excerpt: TRANSFER, copy: TRANSFER, slots: null, accountDigits: '0042' },
    )
    await sweep()
    expect(textOf(events[0]!)).toEqual({ body: null, body_excerpt: null, merchant_raw: null })
    expect(rec(id).merchant_raw).toBeNull()
    // Still waiting: its card is how the list picks the account.
    expect(event(events[0]!).account_digits).toBe('0042')
  })

  it('of two pushes of one payment, takes the old one’s and leaves the young one’s', async () => {
    const { rec: id, events } = pay(
      { description: LOW_BALANCE },
      { receivedAt: ago(61 * DAY), body: LOW_BALANCE },
      { receivedAt: ago(59 * DAY), body: CARD, copy: 'Panaderia Lunar' },
    )
    await sweep()
    expect([event(events[0]!).body, event(events[1]!).body, rec(id).merchant_raw]).toEqual([null, CARD, null])
  })

  it('whoever it belongs to: an owner from the old address with no account row, a numbered one, and others', async () => {
    sqlite.prepare("INSERT INTO users (email, created_at) VALUES ('kim@example.com', '2027-01-01 00:00:00')").run()
    const owners = [ALEX, 'u1', SAM]
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM users WHERE legacy_owner = ?').get(ALEX)).toEqual({ n: 0 })
    const paid = owners.map((owner) =>
      pay({ owner, description: TRANSFER }, { receivedAt: ago(61 * DAY), body: TRANSFER }),
    )
    expect(await sweep()).toBe(
      'capture: 3 message(s) forgotten, 3 notification text(s) blanked, 0 decided notification(s) cleared of numbers',
    )
    for (const { rec: id, events } of paid) expect([rec(id).merchant_raw, event(events[0]!).body]).toEqual([null, null])
  })

  it('a description another person’s push happens to start with is not theirs to forget', async () => {
    const mine = pay({ owner: ALEX, description: TRANSFER }, { receivedAt: ago(10 * DAY), body: TRANSFER })
    const theirs = pay({ owner: SAM, description: CARD }, { receivedAt: ago(61 * DAY), body: CARD })
    // A push that names a payment of somebody else, as no writer does, still clears only its own owner's copy.
    sqlite
      .prepare('UPDATE capture_events SET rec_id = ?, body = ? WHERE id = ?')
      .run(mine.rec, TRANSFER, theirs.events[0]!)
    await sweep()
    expect(rec(mine.rec).merchant_raw).toBe(TRANSFER)
  })
})

describe('a decided payment', () => {
  it.each(['submitted', 'dismissed'] as const)(
    '%s, whose learning failed, loses its numbers and card digits a day later and not before',
    async (state) => {
      const late = pay(
        { state, decidedAt: ago(DAY + 1), description: 'Panaderia Lunar' },
        { receivedAt: ago(5 * DAY), body: null, accountDigits: '0042' },
      )
      const recent = pay(
        { state, decidedAt: ago(DAY), description: 'Panaderia Lunar' },
        { receivedAt: ago(5 * DAY), body: null },
      )
      const open = pay({ description: 'Panaderia Lunar' }, { receivedAt: ago(90 * DAY), body: null })
      await sweep()
      expect(numbersOf(late.events[0]!)).toEqual({ slots: null, last4: null, account_digits: null })
      expect(numbersOf(recent.events[0]!)).toEqual({ slots: SLOTS, last4: '4821', account_digits: null })
      expect(numbersOf(open.events[0]!)).toEqual({ slots: SLOTS, last4: '4821', account_digits: null })
      // Nothing else of it: the name stays, and the outcome stays empty, since nothing was learned.
      expect([rec(late.rec).merchant_raw, event(late.events[0]!).outcome]).toEqual(['Panaderia Lunar', null])
    },
  )

  it('with no date of its decision, made by hand, loses them a day after the payment came in', async () => {
    const old = pay({ state: 'dismissed', description: null }, { receivedAt: ago(DAY + 1), body: null })
    const young = pay({ state: 'dismissed', description: null }, { receivedAt: ago(DAY), body: null })
    sqlite.exec('UPDATE recommendations SET decided_at = NULL')
    await sweep()
    expect(numbersOf(old.events[0]!)).toEqual({ slots: null, last4: null, account_digits: null })
    expect(numbersOf(young.events[0]!)).toEqual({ slots: SLOTS, last4: '4821', account_digits: null })
  })

  it('with each of its pushes, a joined one too, and only those holding something', async () => {
    const { events } = pay(
      { state: 'dismissed', description: null },
      { receivedAt: ago(5 * DAY), body: null, slots: null },
      { receivedAt: ago(5 * DAY), body: null, last4: null },
      { receivedAt: ago(5 * DAY), body: null, slots: null, last4: null, accountDigits: '0042' },
    )
    expect(await sweep()).toMatch(/, 3 decided notification\(s\) cleared of numbers$/)
    for (const id of events) expect(numbersOf(id)).toEqual({ slots: null, last4: null, account_digits: null })
  })

  it('decided after the text was already gone: nothing is left to compare, and nothing is', async () => {
    const { rec: id, events } = pay({ description: TRANSFER }, { receivedAt: ago(61 * DAY), body: TRANSFER })
    await sweep()
    sqlite.prepare("UPDATE recommendations SET state = 'dismissed', decided_at = ? WHERE id = ?").run(ago(3 * DAY), id)
    expect(textOf(events[0]!)).toEqual({ body: null, body_excerpt: null, merchant_raw: null })
    expect(rec(id).merchant_raw).toBeNull()
  })

  it('that somehow still holds text loses it at 60 days like any other, and its copy of the message first', async () => {
    const { rec: id, events } = pay(
      { state: 'submitted', description: TRANSFER },
      { receivedAt: ago(61 * DAY), body: TRANSFER },
    )
    await sweep()
    expect([rec(id).merchant_raw, event(events[0]!).body, event(events[0]!).slots]).toEqual([null, null, null])
  })
})

describe('a run', () => {
  /** Some of everything, for three people. */
  function backlog() {
    for (const owner of [ALEX, 'u1', SAM]) {
      pay({ owner, description: TRANSFER }, { receivedAt: ago(61 * DAY), body: TRANSFER })
      pay({ owner, description: 'Panaderia Lunar' }, { receivedAt: ago(62 * DAY) })
      pay({ owner, state: 'dismissed', description: null }, { receivedAt: ago(3 * DAY), body: null })
      pay({ owner, description: CARD }, { receivedAt: ago(DAY) })
    }
  }

  it('changes only the text, copies and numbers it names, and nothing learned, nobody’s ledger, no key', async () => {
    backlog()
    sqlite.exec(`INSERT INTO capture_templates (owner, template_id, source, title, skeleton, first_seen, last_seen)
      VALUES ('${ALEX}', 't1', 'mybank', 'Transferencia', 'Has recibido <N> EUR de Lucia Inventada', '2027-01-01', '2027-03-01')`)
    const before = everything()
    await sweep()
    const after = everything()
    for (const table of Object.keys(before))
      if (table !== 'capture_events' && table !== 'recommendations') expect(after[table], table).toEqual(before[table])
    const cleared = new Set(['merchant_raw', 'body', 'body_excerpt', 'slots', 'last4', 'account_digits'])
    for (const table of ['capture_events', 'recommendations']) {
      const strip = (rows: unknown[]) =>
        (rows as Row[]).map((row) => Object.fromEntries(Object.entries(row).filter(([column]) => !cleared.has(column))))
      expect(strip(after[table]!), table).toEqual(strip(before[table]!))
    }
    // The name inside a remembered wording stays: the person chose to keep those.
    expect(after.capture_templates).toEqual(before.capture_templates)
  })

  it('run twice changes nothing the second time, and a missed day is made up by the next', async () => {
    backlog()
    await sweep(new Date(RUN.getTime() - 3 * DAY))
    await sweep()
    const once = everything()
    expect(await sweep()).toBe(
      'capture: 0 message(s) forgotten, 0 notification text(s) blanked, 0 decided notification(s) cleared of numbers',
    )
    expect(everything()).toEqual(once)
  })

  it('run at once with another does the work once', async () => {
    backlog()
    const lines = await Promise.all([sweep(), sweep()])
    expect(lines.map((line) => /(\d+) notification text/.exec(line)?.[1]).sort()).toEqual(['0', '6'])
  })

  it.each([
    ['the copies', 'UPDATE ON recommendations'],
    ['the numbers', 'UPDATE OF slots ON capture_events'],
  ])('cut off at %s changes nothing and fails, and the next does it all', async (_what, event) => {
    backlog()
    const before = everything()
    sqlite.exec(`CREATE TRIGGER cut AFTER ${event} BEGIN SELECT RAISE(ABORT, 'cut off'); END`)
    await expect(sweep()).rejects.toThrow('cut off')
    expect(everything()).toEqual(before)

    sqlite.exec('DROP TRIGGER cut')
    expect(await sweep()).toBe(
      'capture: 3 message(s) forgotten, 6 notification text(s) blanked, 3 decided notification(s) cleared of numbers',
    )
  })

  it('past its limit leaves the rest for the next run, and never a push whose copy it has not forgotten yet', async () => {
    const first = pay({ description: TRANSFER }, { receivedAt: ago(62 * DAY), body: TRANSFER })
    const second = pay({ description: CARD }, { receivedAt: ago(61 * DAY) })
    const named = pay({ description: 'Panaderia Lunar' }, { receivedAt: ago(61 * DAY) })
    expect(await sweep(RUN, 1)).toMatch(
      /^capture: 1 message\(s\) forgotten, 1 notification text\(s\) blanked, .*; more may be waiting/,
    )
    const forgotten = [first, second].find(({ rec: id }) => rec(id).merchant_raw === null)!
    const waiting = forgotten === first ? second : first
    // The one whose copy is still there keeps its text, so the next run can still tell its copy from a name.
    expect(event(waiting.events[0]!).body).not.toBeNull()

    await sweep()
    expect([rec(first.rec).merchant_raw, rec(second.rec).merchant_raw, rec(named.rec).merchant_raw]).toEqual([
      null,
      null,
      'Panaderia Lunar',
    ])
    for (const { events } of [first, second, named]) expect(event(events[0]!).body).toBeNull()
  })

  it('by default changes at most 5,000 rows of each kind', async () => {
    sqlite.exec('BEGIN')
    for (let i = 0; i < 5_001; i += 1)
      pay({ state: 'dismissed', description: CARD, decidedAt: ago(DAY + 1) }, { receivedAt: ago(61 * DAY) })
    sqlite.exec('COMMIT')
    expect(await sweep()).toBe(
      'capture: 5000 message(s) forgotten, 5000 notification text(s) blanked, ' +
        '5000 decided notification(s) cleared of numbers; more may be waiting for the next run',
    )
  })

  it('never blanks a push whose payment still copies it, even on its own', () => {
    const message = pay({ description: TRANSFER }, { receivedAt: ago(61 * DAY), body: TRANSFER })
    const named = pay({ description: 'Panaderia Lunar' }, { receivedAt: ago(61 * DAY) })
    sqlite.prepare(BLANK_OLD_TEXT_SQL).run(ago(KEEP), 10)
    expect([event(message.events[0]!).body, event(named.events[0]!).body]).toEqual([TRANSFER, null])
  })

  it('never clears the numbers of a payment still waiting, whatever its row says of a decision', () => {
    const { events } = pay({ description: 'Panaderia Lunar', decidedAt: ago(10 * DAY) }, { receivedAt: ago(90 * DAY) })
    sqlite.prepare(CLEAR_DECIDED_NUMBERS_SQL).run(ago(DAY), 10)
    expect(numbersOf(events[0]!)).toEqual({ slots: SLOTS, last4: '4821', account_digits: null })
  })

  it('on a database with no capture at all changes nothing', async () => {
    const before = everything()
    expect(await sweep()).toMatch(/^capture: 0 message/)
    expect(everything()).toEqual(before)
  })
})
