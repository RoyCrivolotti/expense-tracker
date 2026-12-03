import { describe, expect, it } from 'vitest'
import { answerSame, type SameRequest } from '#src/domain/application/samePayment.ts'
import { listRecommendations } from '#src/domain/application/recommendationService.ts'
import { PARTS, PATHS, both, centsOf, enteredAs, instant, push } from '#src/domain/capture/sameMoney.cases.ts'
import type { Item } from '#src/domain/capture/sameMoney.cases.ts'
import { entryKey } from '#src/domain/capture/sameMoney.ts'
import type { Recommendation } from '#src/domain/ports/captureRecommendations.ts'
import type { CaptureRepository } from '#src/domain/ports/captureRepository.ts'
import { migratedDatabase, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { createD1CaptureRepository } from '../adapters/d1CaptureRepository'
import { createD1ExpenseRepository } from '../adapters/d1ExpenseRepository'

/*
 * The table of `sameMoney.cases.ts` again, through the real statements: every notice is stored, joined or not, every entry
 * is a row, and the list says what is asked. It must be what the rule alone says in `sameMoney.test.ts`. The rows about
 * wordings never seen are left to that test, since a wording is found by the capture Worker.
 */

const sqlite = migratedDatabase()
const env = { DB: sqliteD1(sqlite) }
sqlite.exec(
  "INSERT INTO categories (id, owner, name, monthly_budget_cents, sort_order, active) VALUES (1, 'a', 'Home', 0, 1, 1)",
)
const captures: CaptureRepository = createD1CaptureRepository(env)
const expenses = createD1ExpenseRepository(env)
const NOW = new Date('2026-07-10T10:00:00Z')

let people = 0
let ids = 0
/** Ids that sort anyhow, as real ones do. */
const nextId = () => {
  ids += 1
  return `${((ids * 2654435761) % 2 ** 32).toString(16).padStart(8, '0')}-0000-4000-8000-${String(ids).padStart(12, '0')}`
}

interface Person {
  owner: string
  /** The letter of each payment, by its id. */
  letters: Map<string, string>
  joins: string[]
}

function addEntry(
  owner: string,
  account: number,
  item: Item,
): number {
  const row = enteredAs(item)
  const { lastInsertRowid } = sqlite
    .prepare(
      `INSERT INTO transactions (owner, date, budget_month, description, account_id, category_id, type, amount_cents, cancelled)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, 0)`,
    )
    .run(owner, row.date, row.date.slice(0, 7), row.description, account, row.type, row.amountCents)
  return Number(lastInsertRowid)
}

async function storeNotice(
  owner: string,
  item: Item,
  known: Set<string>,
) {
  const id = nextId()
  const dates = push(item)
  const createdAt = new Date(instant(item)).toISOString()
  const templateId = `${owner} ${item.kind}`
  const template = known.has(templateId)
    ? ({ kind: 'existing', templateId } as const)
    : ({ kind: 'new', template: { templateId, title: item.kind, skeleton: item.kind } } as const)
  known.add(templateId)
  const shared = { amountCents: centsOf(item), currency: item.currency ?? 'EUR', merchantRaw: item.id, ...dates }
  const recorded = await captures.recordCapture(
    {
      ...shared,
      id: `event-${id}`,
      keyId: owner,
      source: 'bank-example',
      replayKey: id,
      kind: 'push',
      amountMinus: item.kind === 'balance' || item.minus === true,
      last4: null,
      accountDigits: null,
      offsetMinutes: 120,
      receivedAt: createdAt,
      shapeId: item.kind,
      body: `notice ${item.id}`,
    },
    {
      ...shared,
      id,
      accountId: null,
      descriptionSuggested: null,
      suggestedType: item.type === undefined ? 'expense' : item.type,
      createdAt,
    },
    undefined,
    template,
  )
  const joined = sqlite.prepare('SELECT rec_id FROM capture_events WHERE id = ?').get(`event-${id}`) as {
    rec_id: string
  }
  return { id, joined: recorded === 'grouped' ? joined.rec_id : null }
}

/** One person with these items, stored as they came. */
async function personWith(items: readonly Item[]): Promise<Person> {
  people += 1
  const owner = `casey${people}@example.com`
  await captures.createKey({
    keyId: owner,
    owner,
    label: 'Phone',
    secretHash: 'hash',
    createdAt: '2026-01-01T00:00:00.000Z',
  })
  const account = Number(
    sqlite
      .prepare(
        "INSERT INTO accounts (owner, name, kind, settlement, active) VALUES (?, 'Debit', 'debit', 'immediate', 1)",
      )
      .run(owner).lastInsertRowid,
  )
  const letters = new Map<string, string>()
  const keys = new Map<string, string>()
  const joins: string[] = []
  const known = new Set<string>()
  const inOrder = [...items].sort((a, b) => a.at - b.at)
  for (const item of inOrder.filter((i) => i.kind === 'typed')) {
    keys.set(item.id, entryKey(addEntry(owner, account, item)))
  }
  for (const item of inOrder.filter((i) => i.kind !== 'typed')) {
    const { id, joined } = await storeNotice(owner, item, known)
    if (joined !== null) {
      joins.push(`join ${letters.get(joined)}+${item.id}`)
      continue
    }
    letters.set(id, item.id)
    keys.set(item.id, id)
    if (!item.added) continue
    const txnId = addEntry(owner, account, item)
    expect(await captures.decideRecommendation(owner, id, { state: 'submitted', txnId, at: NOW.toISOString() })).toBe(
      true,
    )
  }
  for (const item of items) {
    const gone = Array.from({ length: item.askedBefore ?? 0 }, (_, n) => `gone ${n}`)
    const others = [...gone, ...(item.differentFrom ? [keys.get(item.differentFrom) ?? 'gone'] : [])]
    for (const other of others) {
      const [a, b] = [keys.get(item.id)!, other].sort() as [string, string]
      sqlite.prepare("INSERT INTO capture_same_answers VALUES (?, ?, ?, 0, 't')").run(owner, a, b)
    }
  }
  return { owner, letters, joins }
}

interface Asked {
  asks: string
  /** The payment a yes removes, and what its routes are sent. */
  goes: string
  request: SameRequest
}

/** The questions of the person's list, each once. */
async function askedOf({ owner, letters }: Person): Promise<Asked[]> {
  const { recommendations } = await listRecommendations(captures, owner, 50)
  const byId = new Map<string, Recommendation>(recommendations.map((r) => [r.id, r]))
  return recommendations.flatMap((r): Asked[] => {
    const question = r.samePayment
    if (!question || question.stays === 'this') return []
    const { other } = question
    const entry = 'entry' in other ? other.entry : null
    const payment = 'payment' in other ? byId.get(other.payment)! : null
    if (payment) expect(payment.samePayment).toEqual({ ...question, other: { payment: r.id }, stays: 'this' })
    const seen = { amountCents: r.suggestion?.amountCents ?? r.amountCents!, text: r.merchantRaw }
    return [
      {
        asks: both(letters.get(r.id)!, entry ? entry.description : letters.get(payment!.id)!),
        goes: r.id,
        request: entry
          ? { other: { entry: entry.transactionId }, seen: { ...seen, otherText: entry.description } }
          : { other: { payment: payment!.id }, seen: { ...seen, otherText: payment!.merchantRaw } },
      },
    ]
  })
}

const rows = Object.entries(PARTS).flatMap(([part, of]) => (part === 'wordings never seen before' ? [] : of))

describe('the list asks what the rule says', () => {
  it.each(rows)('%s', async (_name, { items, wanted }) => {
    const person = await personWith(items)
    const asked = (await askedOf(person)).map((q) => `ask ${q.asks}`).sort()
    expect(wanted.split(' or ')).toContain([...person.joins, ...asked].join(', ') || 'nothing')
  })
})

describe('the answers one after the other leave what the rule says', () => {
  it.each(PATHS)('%s', async (_name, { items, answers, wanted }) => {
    const person = await personWith(items)
    for (const answer of answers) {
      const [pair, verdict] = answer.split(' ') as [string, string]
      const question = (await askedOf(person)).find((q) => q.asks === pair)
      expect(question, pair).toBeDefined()
      const { goes, request } = question!
      expect(await answerSame(captures, expenses, person.owner, goes, verdict === 'same', request, NOW)).toEqual({
        ok: true,
      })
    }
    expect(await askedOf(person)).toEqual([])
    const { recommendations } = await listRecommendations(captures, person.owner, 50)
    const left = recommendations.map((r) => person.letters.get(r.id)!).sort()
    expect(left.length === 0 ? 'nothing left to review' : `left to review: ${left.join('+')}`).toBe(wanted)
  })
})

describe('the check on adding a payment still agrees with the list', () => {
  const alone = rows.filter(([, r]) => r.items.filter((i) => i.kind !== 'typed' && !i.added).length === 1)
  it.each(alone)('%s', async (_name, { items }) => {
    const { owner } = await personWith(items)
    const [waiting] = (await listRecommendations(captures, owner, 50)).recommendations
    const found = await captures.findPossibleMatch(owner, {
      ...waiting!,
      push: { occurredAt: waiting!.occurredAt, localDate: waiting!.localDate },
    })
    expect(found).toEqual(waiting!.possibleMatch)
  })
})
