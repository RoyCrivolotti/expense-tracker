/**
 * The lock screen against the review row. `paymentNotices` is what the capture Worker says of a waiting payment and
 * `describeRecommendation` with `rowButton` what the card shows for it; over the series fixture they must agree on
 * whether one tap adds the payment, and on what that tap saves.
 */
import { describe, expect, it } from 'vitest'
import type { RecommendationInfo } from '#src/data/recommendationsApi.ts'
import { paymentNotices } from '#src/domain/capture/noticePage.ts'
import type { NoticeContext, NoticeReason, PaymentNotice } from '#src/domain/capture/notice.ts'
import { buildMerchantIndex } from '#src/domain/capture/review.ts'
import type { Suggestion } from '#src/domain/capture/suggestion.ts'
import { groupKeyString, groupTransactions } from '#src/domain/engine/recurringDetect.ts'
import { seriesFromTransactions } from '#src/domain/engine/recurringSeries.ts'
import { makeRecommendation, makeSeriesModel } from '#src/testing/reviewKit.ts'
import { describeRecommendation, transactionOf } from './reviewFields'
import { rowButton, rowNote } from './reviewRowText'
import { seriesHintsOf } from './reviewSeries'

const model = makeSeriesModel()
const merchants = buildMerchantIndex(model.dataset.transactions, '2026-11-14')
const series = seriesFromTransactions(model.dataset.transactions)
const musicPlan = groupTransactions([...model.dataset.transactions]).find((g) => g.label === 'Music Plan')!
const ctx: NoticeContext = {
  categories: new Map(model.dataset.categories.filter((c) => c.active).map((c) => [c.id, c.name])),
  accounts: new Set(model.dataset.accounts.filter((a) => a.active).map((a) => a.id)),
  rolloverDay: model.dataset.settings.budgetRolloverDay,
}

/** What the card shows for each payment of a page, as the Dashboard works it out. */
function rowsOf(page: RecommendationInfo[]) {
  const hints = seriesHintsOf(page, model, merchants, {})
  return page.map((rec) => describeRecommendation(rec, model, merchants, hints.get(rec.id)))
}

const suggestion = (over: Partial<Suggestion> = {}): Suggestion => ({
  description: 'Films',
  categoryId: 1,
  type: 'expense',
  accountId: 1,
  amountCents: 1299,
  sightings: 3,
  settled: true,
  reasons: [],
  ...over,
})

/** A push whose bank text no typed row knows, so only the suggestion and the series name it. */
function push(
  over: Partial<RecommendationInfo>,
  s: Partial<Suggestion> | null = {},
): RecommendationInfo {
  const localDate = over.localDate ?? '2026-11-11'
  return makeRecommendation({
    merchantRaw: 'PAYPROC*XY 77',
    accountId: null,
    localDate,
    // Pushed as it happened, mid-morning: the day is the phone's own, not one the bank wrote.
    occurredAt: `${localDate}T09:41:07+01:00`,
    createdAt: `${localDate}T08:41:08.000Z`,
    suggestion: s === null ? null : suggestion(s),
    ...over,
  })
}

/** The day each series of the fixture waits for its November charge, by its amount. */
const DUE: Record<number, string> = {
  1299: '2026-11-11',
  2500: '2026-11-12',
  999: '2026-11-14',
  40000: '2026-11-20',
  185000: '2026-11-25',
  60000: '2026-11-03',
}

type Pair = [PaymentNotice, ReturnType<typeof rowsOf>[number]]

const both = (page: RecommendationInfo[]): Pair[] => {
  const notices = paymentNotices(page, ctx, series)
  return rowsOf(page).map((view, i) => [notices[i]!, view])
}

describe('a payment that fits a monthly series', () => {
  it.each([
    ['a series under another name and category', { description: 'Films' }, 'monthly', 'Monthly, due 10 Nov'],
    ['an investment series', { description: 'Broker', amountCents: 40000 }, 'check-type', 'Check the type'],
    ['two series of one amount', { description: 'Tunes', amountCents: 999 }, 'which-monthly', 'Which monthly bill?'],
    [
      'a series paid from another account',
      { description: 'Gym', amountCents: 2500 },
      'moved-account',
      'Check the account',
    ],
    [
      'two series of money coming in',
      { description: 'Lodger', amountCents: 60000, type: 'income' },
      'which-monthly-in',
      'Which monthly payment?',
    ],
    [
      'one series of money coming in, under another name',
      { description: 'Wages', amountCents: 185000, type: 'income' },
      'monthly-in',
      'Monthly, due 25 Nov',
    ],
  ] as Array<[string, Partial<Suggestion>, NoticeReason, string]>)(
    'is not called ready: %s',
    (_name, s, reason, note) => {
      const localDate = DUE[s.amountCents ?? 1299]!
      const [[notice, view]] = both([push({ localDate }, s)]) as [Pair]
      expect(rowButton(view)).toBe('review')
      expect(rowNote(view, 'sheet', '2026-11-30').text).toBe(note)
      expect(notice.verdict).toEqual({ ready: false, reason })
    },
  )

  it('is ready when the person’s own name for it already is the series’ name, as the row offers Add', () => {
    const [[notice, view]] = both([push({}, { description: 'Video Stream', categoryId: 2 })]) as [Pair]
    expect(rowButton(view)).toBe('add')
    expect(notice.verdict).toEqual({ ready: true, type: 'expense', category: 'Groceries' })
  })

  it('asks about both of two payments that fit one month’s charge, where the card gives it to the older', () => {
    const older = push({ id: 'rec-a', localDate: '2026-11-10' })
    const newer = push({ id: 'rec-b' })
    const [[first, firstRow], [second, secondRow]] = both([newer, older]) as [Pair, Pair]
    expect([rowButton(firstRow), rowButton(secondRow)]).toEqual(['add', 'review'])
    // The device may hold only the newer one, and would then give it the charge.
    expect([first.verdict, second.verdict]).toEqual([
      { ready: false, reason: 'monthly' },
      { ready: false, reason: 'monthly' },
    ])
  })

  it('asks for a look where the person’s name for it is a series they stopped on the device', () => {
    const rec = push({}, { description: 'Music Plan', categoryId: 2 })
    const stopped = { [groupKeyString(musicPlan.key)]: { after: musicPlan.dates.at(-1)! } }
    const hint = seriesHintsOf([rec], model, merchants, stopped).get(rec.id)
    const view = describeRecommendation(rec, model, merchants, hint)
    expect(view.hint?.kind).toBe('renamed')
    expect(rowButton(view)).toBe('review')
    // With nothing stopped the row offers Add; the server cannot tell the two apart, so it asks either way.
    expect(rowButton(rowsOf([rec])[0]!)).toBe('add')
    expect(paymentNotices([rec], ctx, series)[0]?.verdict).toEqual({ ready: false, reason: 'monthly' })
  })
})

describe('over many generated payments', () => {
  const names = [
    'Films',
    'Video Stream',
    'Broker',
    'Index Plan',
    'Tunes',
    'Music Plan',
    'Gym',
    'Wages',
    'Pay Example',
    'Rent Share',
    null,
  ]
  const amounts = [1299, 2500, 999, 40000, 185000, 60000, 1250]
  const types = ['expense', 'income', 'refund', 'investment', null] as const
  const accounts = [1, 2, null]
  // A category in use with a settled name, one no longer in use, and a name typed once.
  const habits = [
    { categoryId: 1, sightings: 3, settled: true },
    { categoryId: 3, sightings: 3, settled: true },
    { categoryId: 1, sightings: 1, settled: false },
  ]
  const FAR = '2026-12-20'

  /** Every combination of one value from each list. */
  const product = <T>(lists: readonly (readonly T[])[]): T[][] =>
    lists.reduce<T[][]>((rows, list) => rows.flatMap((row) => list.map((value) => [...row, value])), [[]])

  const CARD = { source: 'mybank', digits: '4321' }

  /**
   * Pages of one payment at each amount, so both sides are asked once a page and not once a payment. The amounts are
   * the charges of different series, so no two payments of a page compete for one charge.
   */
  function generated(): RecommendationInfo[][] {
    // A card the push showed only matters while no account is known for it.
    const paidWith = [...accounts.map((accountId) => ({ accountId, card: null })), { accountId: null, card: CARD }]
    const grid = product<unknown>([names, types, paidWith, habits, [true, false]])
    return grid.map(([description, type, paid, habit, due]) => {
      const { accountId, card } = paid as (typeof paidWith)[number]
      return amounts.map((amountCents) => {
        const s = { description, amountCents, type, accountId, ...(habit as object) } as Partial<Suggestion>
        const localDate = due ? (DUE[amountCents] ?? '2026-11-11') : FAR
        return push({ id: `rec-${amountCents}`, localDate, card }, s)
      })
    })
  }

  it('never says ready where the row says Review, asks where the row offers Add only for a name that is a live series, and names what a tap saves', () => {
    let checked = 0
    let ready = 0
    let fitted = 0
    let cautious = 0
    for (const [notice, view] of generated().flatMap(both)) {
      const { rec } = view
      const label = JSON.stringify({ ...rec.suggestion, localDate: rec.localDate, card: rec.card })
      checked += 1
      if (view.hint) fitted += 1
      const add = rowButton(view) === 'add'
      if (notice.verdict.ready && !add) expect.fail(`lock screen ready, row ${rowButton(view)}: ${label}`)
      // The one way they may differ: the server asks about a series where the row, which knows that the person's
      // name for the payment is a live series and not a stopped one, gives no hint.
      if (add && !notice.verdict.ready) {
        cautious += 1
        expect(view.hint, label).toBeNull()
        expect(['monthly', 'monthly-in', 'check-type'], label).toContain(notice.verdict.reason)
      }
      if (!notice.verdict.ready) continue
      ready += 1
      const saved = transactionOf(view)
      expect(saved, label).toMatchObject({ amountCents: notice.amountCents, type: notice.verdict.type })
      expect(view.categoryName, label).toBe(notice.verdict.category)
      expect(view.description, label).toBe(notice.name)
    }
    // The grid must reach all three: payments a series fits, payments one tap adds, and the rest.
    expect(checked).toBe(names.length * amounts.length * types.length * (accounts.length + 1) * habits.length * 2)
    expect(fitted).toBeGreaterThan(1000)
    expect(ready).toBeGreaterThan(100)
    expect(cautious).toBeGreaterThan(0)
    expect(cautious).toBeLessThan(ready)
  })
})
