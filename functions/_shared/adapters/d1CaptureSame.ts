import { cardBillOutcome, shownType } from '#src/domain/capture/cardBill.ts'
import { paymentDirection, rowDirection } from '#src/domain/capture/direction.ts'
import { ANNOUNCED_CHARGE_DAYS } from '#src/domain/capture/duplicate.ts'
import { merchantKeyOf } from '#src/domain/capture/merchants.ts'
import type { Wording } from '#src/domain/capture/grouping.ts'
import { shiftDay } from '#src/domain/capture/reviewDates.ts'
import { entryKey, sameQuestions, type Money } from '#src/domain/capture/sameMoney.ts'
import type { SameAnswer } from '#src/domain/capture/sameAnswers.ts'
import type { Recommendation } from '#src/domain/ports/captureRecommendations.ts'
import type { SameMoney, SavedRow } from '#src/domain/ports/captureSame.ts'
import { SAME_ADDED_SQL, SAME_ANSWERS_SQL, SAME_TYPED_SQL, SAME_WORDINGS_SQL } from '../capture/captureSameSql'
import { missingSchema, rows } from './d1CaptureSupport'

interface PushRow {
  template_id: string | null
  shape_id: string | null
  amount_minus: number | null
}

interface EntryRow {
  id: number
  date: string
  description: string
  type: string
  amount_cents: number
  account_id: number
}

type AddedRow = EntryRow & PushRow & { rec_id: string; occurred_at: string; local_date: string; created_at: string }

const wordingOf = (r: PushRow): Wording => ({ templateId: r.template_id, shapeId: r.shape_id })

function groupBy<T, K>(
  list: readonly T[],
  keyOf: (item: T) => K,
): Map<K, T[]> {
  const groups = new Map<K, T[]>()
  for (const item of list) groups.set(keyOf(item), [...(groups.get(keyOf(item)) ?? []), item])
  return groups
}

/** A waiting payment as the person sees it: the suggested amount and type when there is a suggestion. */
function waitingMoney(
  r: Recommendation,
  pushes: readonly PushRow[],
): Money {
  return {
    key: r.id,
    amountCents: r.suggestion ? r.suggestion.amountCents : r.amountCents,
    currency: r.currency,
    direction: paymentDirection(shownType(r)),
    date: r.localDate,
    push: { occurredAt: r.occurredAt, localDate: r.localDate },
    minus: pushes[0]?.amount_minus === 1,
    wordings: pushes.map(wordingOf),
    createdAt: r.createdAt,
    name: merchantKeyOf(r.merchantRaw),
  }
}

/** What the person is about to save, in place of what the notice said. Its notice and wordings stay. */
const asSaved = ({ date, type, amountCents }: SavedRow) => ({
  date,
  amountCents: Math.abs(amountCents),
  currency: 'EUR',
  direction: rowDirection(type, amountCents),
})

function entryMoney(
  t: EntryRow,
  pushes: readonly AddedRow[],
): Money {
  const made = pushes[0]
  return {
    key: entryKey(t.id),
    amountCents: Math.abs(t.amount_cents),
    currency: 'EUR',
    direction: rowDirection(t.type, t.amount_cents),
    date: made?.local_date ?? t.date,
    push: made ? { occurredAt: made.occurred_at, localDate: made.local_date } : null,
    minus: made?.amount_minus === 1,
    wordings: pushes.map(wordingOf),
    createdAt: made?.created_at ?? '',
    entry: {
      row: {
        transactionId: t.id,
        description: t.description,
        date: t.date,
        amountCents: t.amount_cents,
        type: t.type,
        accountId: t.account_id,
      },
      answeredBy: made?.rec_id ?? null,
    },
  }
}

async function readAnswers(
  db: D1Database,
  owner: string,
): Promise<SameAnswer[]> {
  try {
    const found = await rows<{ item_a: string; item_b: string; same: number }>(db, SAME_ANSWERS_SQL, owner)
    return found.map((r) => ({ a: r.item_a, b: r.item_b, same: r.same === 1 }))
  } catch (error) {
    if (!missingSchema(error)) throw error
    return []
  }
}

/**
 * Everything "Same payment?" compares for a page of payments, in four reads run together. The days reach a week either
 * side of the page, which covers every window of the rule, and the rule itself decides. With `saved`, the page is
 * one payment, compared as the row it is about to become.
 */
export async function moneyOf(
  db: D1Database,
  owner: string,
  page: readonly Recommendation[],
  saved?: SavedRow,
): Promise<SameMoney> {
  if (page.length === 0) return { items: [], answers: [] }
  const days = page.flatMap((r) => [r.localDate, r.occurredAt.slice(0, 10)]).concat(saved?.date ?? [])
  days.sort()
  const amounts = saved
    ? [Math.abs(saved.amountCents)]
    : page.map((r) => (r.suggestion ? r.suggestion.amountCents : r.amountCents)).filter(Boolean)
  const near = [
    owner,
    shiftDay(days[0]!, -ANNOUNCED_CHARGE_DAYS),
    shiftDay(days[days.length - 1]!, ANNOUNCED_CHARGE_DAYS),
    JSON.stringify([...new Set(amounts)]),
  ] as const
  const [pushes, typed, added, answers] = await Promise.all([
    rows<PushRow & { rec_id: string }>(db, SAME_WORDINGS_SQL, owner, JSON.stringify(page.map((r) => r.id))),
    rows<EntryRow>(db, SAME_TYPED_SQL, ...near),
    rows<AddedRow>(db, SAME_ADDED_SQL, ...near),
    readAnswers(db, owner),
  ])
  const pushesOf = groupBy(pushes, (p) => p.rec_id)
  return {
    items: [
      ...page.map((r) => {
        const money = waitingMoney(r, pushesOf.get(r.id) ?? [])
        return saved ? { ...money, ...asSaved(saved) } : money
      }),
      ...typed.map((t) => entryMoney(t, [])),
      ...[...groupBy(added, (t) => t.id).values()].map((of) => entryMoney(of[0]!, of)),
    ],
    answers,
  }
}

/**
 * Whether a payment is asked about as a card's bill whatever the device knows, by its sender's name or the person's
 * earlier answer. The amount alone points at a card only when the payment fits no monthly series, which the device
 * judges, so the screen settles that one.
 */
const isCardBill = (r: Recommendation) =>
  cardBillOutcome(r.cardBill ?? null, { fitsSeries: true, edge: false }).kind !== 'none'

/** Without the payments of the page that are a card's bill: those take no answer to "Same payment?". */
export function withoutCardBills(
  page: readonly Recommendation[],
  { items, answers }: SameMoney,
): SameMoney {
  const bills = new Set(page.filter(isCardBill).map((r) => r.id))
  return { items: items.filter((m) => !bills.has(m.key)), answers, cardBill: bills.size > 0 }
}

/**
 * Adds the "Same payment?" question of each payment of a page, or null. A card's bill told twice is paired here too: the
 * screen asks about the bill, once for both.
 */
export function withSameQuestions(
  page: readonly Recommendation[],
  { items, answers }: SameMoney,
): Recommendation[] {
  const questions = sameQuestions(items, answers)
  return page.map((r) => ({ ...r, samePayment: questions.get(r.id) ?? null }))
}
