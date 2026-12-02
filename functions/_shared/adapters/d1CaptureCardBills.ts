import {
  cardBillFor,
  shownType,
  type CardBillAccount,
  type CardBillAnswer,
  type CardBillContext,
  type CardStatement,
} from '#src/domain/capture/cardBill.ts'
import { merchantKeyOf } from '#src/domain/capture/merchants.ts'
import { DEFAULT_BUDGET_ROLLOVER_DAY } from '#src/domain/engine/dates.ts'
import type { CaptureCardBillStore, CardBillMark } from '#src/domain/ports/captureCardBills.ts'
import type { Recommendation } from '#src/domain/ports/captureRecommendations.ts'
import {
  AMOUNT_MINUS_SQL,
  CARD_BILL_ACCOUNTS_SQL,
  CARD_BILL_ANSWERS_SQL,
  CARD_BILL_BLANK_SQL,
  CARD_BILL_OUTCOME_SQL,
  DECIDE_CARD_BILL_SQL,
  MARK_STATEMENT_PAID_SQL,
  NOT_CARD_BILL_MARK_SQL,
  NOT_CARD_BILL_SQL,
  PAID_STATEMENTS_SQL,
  REMEMBER_NO_SQL,
  REMEMBER_YES_SQL,
  ROLLOVER_DAY_SQL,
  STATEMENT_TOTALS_SQL,
} from '../capture/captureCardBillsSql'
import { changed, rows } from './d1CaptureSupport'

interface AccountRow {
  id: number
  name: string
  settlement: 'immediate' | 'deferred'
  active: number
}

/**
 * The statements of the active deferred cards: every month with something logged, with its total, and every month
 * marked paid, with its day. A month marked paid with nothing logged has a total of zero.
 */
export async function readCardStatements(
  db: D1Database,
  owner: string,
): Promise<CardStatement[]> {
  const [totals, paid] = await Promise.all([
    rows<{ account_id: number; year_month: string; total_cents: number }>(db, STATEMENT_TOTALS_SQL, owner),
    rows<{ account_id: number; year_month: string; paid_on: string | null }>(db, PAID_STATEMENTS_SQL, owner),
  ])
  const byKey = new Map<string, CardStatement>()
  for (const t of totals) {
    byKey.set(`${t.account_id}:${t.year_month}`, {
      accountId: t.account_id,
      yearMonth: t.year_month,
      totalCents: t.total_cents,
      paid: false,
      paidOn: null,
    })
  }
  for (const p of paid) {
    const key = `${p.account_id}:${p.year_month}`
    const known = byKey.get(key)
    byKey.set(key, {
      accountId: p.account_id,
      yearMonth: p.year_month,
      totalCents: known?.totalCents ?? 0,
      paid: true,
      paidOn: p.paid_on,
    })
  }
  return [...byKey.values()]
}

/** A database that has not had migration 0047 yet: the list goes on as if the person had answered nothing. */
const missingSchema = (error: unknown) => error instanceof Error && /no such (table|column)/i.test(error.message)

/** The person's answers for the page: the payments marked "not a card bill" and the answers per merchant key. */
async function answersOf(
  db: D1Database,
  owner: string,
  ids: string[],
  keys: string[],
): Promise<{ notCardBill: Set<string>; answers: Map<string, CardBillAnswer> }> {
  try {
    const [marked, answered] = await Promise.all([
      rows<{ rec_id: string }>(db, NOT_CARD_BILL_SQL, owner, JSON.stringify(ids)),
      keys.length === 0
        ? Promise.resolve([])
        : rows<{ key: string; account_id: number | null; answer: 'yes' | 'no' }>(
            db,
            CARD_BILL_ANSWERS_SQL,
            owner,
            JSON.stringify(keys),
          ),
    ])
    const answers = new Map<string, CardBillAnswer>(
      answered.map((a) => [
        a.key,
        a.answer === 'yes' && a.account_id !== null ? { answer: 'yes', accountId: a.account_id } : { answer: 'no' },
      ]),
    )
    return { notCardBill: new Set(marked.map((m) => m.rec_id)), answers }
  } catch (error) {
    if (!missingSchema(error)) throw error
    return { notCardBill: new Set(), answers: new Map() }
  }
}

/**
 * Adds whether each payment of a page may be a deferred card's bill (`cardBillFor`), as the person will see it: the
 * suggested amount, type and account where there is a suggestion, so it runs after `withSuggestions`. One read of the
 * accounts, and only for a person with an active deferred card the rest, together: the statements, the settings'
 * rollover day, the minus on each push and the person's answers.
 */
export async function withCardBills(
  db: D1Database,
  owner: string,
  page: Recommendation[],
): Promise<Recommendation[]> {
  if (page.length === 0) return page
  const accounts: CardBillAccount[] = (await rows<AccountRow>(db, CARD_BILL_ACCOUNTS_SQL, owner)).map((a) => ({
    id: a.id,
    name: a.name,
    settlement: a.settlement,
    active: a.active === 1,
  }))
  if (!accounts.some((a) => a.settlement === 'deferred' && a.active)) return page.map((r) => ({ ...r, cardBill: null }))
  const ids = page.map((r) => r.id)
  const keys = [...new Set(page.flatMap((r) => merchantKeyOf(r.merchantRaw) ?? []))]
  const [statements, settings, minus, answered] = await Promise.all([
    readCardStatements(db, owner),
    db.prepare(ROLLOVER_DAY_SQL).bind(owner).first<{ budget_rollover_day: number | null }>(),
    rows<{ rec_id: string; amount_minus: number | null }>(db, AMOUNT_MINUS_SQL, owner, JSON.stringify(ids)),
    answersOf(db, owner, ids, keys),
  ])
  const ctx: CardBillContext = {
    accounts,
    statements,
    answers: answered.answers,
    rolloverDay: settings?.budget_rollover_day ?? DEFAULT_BUDGET_ROLLOVER_DAY,
  }
  const minusOf = new Map(minus.map((m) => [m.rec_id, m.amount_minus === null ? null : m.amount_minus === 1]))
  return page.map((r) => {
    const shown = r.suggestion
      ? { amountCents: r.suggestion.amountCents, type: shownType(r), accountId: r.suggestion.accountId }
      : { amountCents: r.amountCents, type: shownType(r), accountId: r.accountId }
    const payment = {
      ...shown,
      currency: r.currency,
      localDate: r.localDate,
      occurredAt: r.occurredAt,
      merchantRaw: r.merchantRaw,
      amountMinus: minusOf.get(r.id) ?? null,
      notCardBill: answered.notCardBill.has(r.id),
    }
    return { ...r, cardBill: cardBillFor(payment, ctx) }
  })
}

/**
 * One batch: the statement, the remembered keys, the pushes' outcome and text, then the decision. Every statement is
 * guarded by the same condition (`ALL_OPEN` in the SQL), so either all of them write or none does.
 */
async function markCardBill(
  db: D1Database,
  owner: string,
  m: CardBillMark,
): Promise<boolean> {
  const guard = [owner, m.accountId, JSON.stringify(m.ids), m.ids.length] as const
  const results = await db.batch([
    ...(m.statement === null
      ? []
      : [db.prepare(MARK_STATEMENT_PAID_SQL).bind(...guard, m.statement.yearMonth, m.statement.paidOn)]),
    ...m.keys.map((key) => db.prepare(REMEMBER_YES_SQL).bind(...guard, key, m.at)),
    db.prepare(CARD_BILL_OUTCOME_SQL).bind(...guard),
    db.prepare(CARD_BILL_BLANK_SQL).bind(...guard),
    db.prepare(DECIDE_CARD_BILL_SQL).bind(...guard, m.at),
  ])
  return (results[results.length - 1]?.meta?.changes ?? 0) > 0
}

export function cardBills(db: D1Database): CaptureCardBillStore {
  return {
    accountSettlement: async (
      owner,
      accountId,
    ) =>
      (
        await db
          .prepare('SELECT settlement FROM accounts WHERE owner = ?1 AND id = ?2')
          .bind(owner, accountId)
          .first<{ settlement: 'immediate' | 'deferred' }>()
      )?.settlement ?? null,
    markCardBill: (
      owner,
      mark,
    ) => markCardBill(db, owner, mark),
    markNotCardBill: async (
      owner,
      id,
      key,
      at,
    ) => {
      if (key === null) return changed(db, NOT_CARD_BILL_MARK_SQL, owner, id)
      const results = await db.batch([
        db.prepare(REMEMBER_NO_SQL).bind(owner, id, key, at),
        db.prepare(NOT_CARD_BILL_MARK_SQL).bind(owner, id),
      ])
      return (results[1]?.meta?.changes ?? 0) > 0
    },
  }
}
