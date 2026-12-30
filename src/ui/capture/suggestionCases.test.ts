/**
 * What capture suggests for a payment, case by case: the name the row shows, its note, its button, and what the
 * notification says. Each case runs the whole path a list read takes (`suggestFor` on the person's memory of the
 * merchant, the monthly series, `describeRecommendation`, `paymentNotices`), so a change to any rule shows here as a
 * changed line and nowhere else. Invented data.
 */
import { describe, expect, it } from 'vitest'
import { ANY_AMOUNT } from '#src/domain/capture/merchants.ts'
import { paymentNotices } from '#src/domain/capture/noticePage.ts'
import type { NoticeContext } from '#src/domain/capture/notice.ts'
import { buildMerchantIndex } from '#src/domain/capture/review.ts'
import { suggestFor, type MerchantRow } from '#src/domain/capture/suggestion.ts'
import type { SuggestedType } from '#src/domain/capture/types.ts'
import { groupKeyString, groupTransactions } from '#src/domain/engine/recurringDetect.ts'
import { seriesFromTransactions } from '#src/domain/engine/recurringSeries.ts'
import type { StoppedSeries } from '#src/domain/engine/recurringUpcoming.ts'
import { makeDataset, makeTransaction } from '#src/testing/factories.ts'
import { makeRecommendation } from '#src/testing/reviewKit.ts'
import type { Transaction } from '#src/types.ts'
import { buildExpenseModel } from '../buildExpenseModel'
import { describeRecommendation } from './reviewFields'
import { rowButton, rowNote, rowTitle } from './reviewRowText'
import { seriesHintsOf } from './reviewSeries'

const EATING_OUT = 1
const GROCERIES = 2
const SUBSCRIPTIONS = 3
const BILLS = 4
const PAY = 5

let nextId = 1

/** One charge a month from August to October 2026 on `day`, at the given prices (one price for all three when single). */
function monthly(
  description: string,
  day: number,
  prices: number | [number, number, number],
  over: Partial<Transaction> = {},
): Transaction[] {
  return ['08', '09', '10'].map((month, i) =>
    makeTransaction({
      id: nextId++,
      date: `2026-${month}-${String(day).padStart(2, '0')}`,
      budgetMonth: `2026-${month}`,
      description,
      accountId: 1,
      categoryId: SUBSCRIPTIONS,
      amountCents: typeof prices === 'number' ? prices : prices[i]!,
      ...over,
    }),
  )
}

/**
 * The person's ledger: every series waits for its November charge. StreamCo bills three subscriptions under one bank
 * name (PhotoVault on the 5th, NewsDaily on the 7th, MusicBox on the 18th), FoodDash bills its membership and its
 * orders under one name, the energy bill changes every month, and a cafe was typed by hand twice.
 */
const ledger: Transaction[] = [
  ...monthly('PhotoVault', 5, 349),
  ...monthly('NewsDaily', 7, 499),
  ...monthly('MusicBox', 18, 1099),
  ...monthly('FoodDash Club', 12, 599),
  ...monthly('Video Max', 10, 799),
  ...monthly('Old Gym', 20, 2500),
  ...monthly('Energy Co', 8, [6120, 5875, 6410], { categoryId: BILLS }),
  ...monthly('Pay Example', 25, 185000, { type: 'income', categoryId: PAY }),
  makeTransaction({ id: nextId++, date: '2026-10-02', description: 'Cafe Example', categoryId: EATING_OUT }),
  makeTransaction({ id: nextId++, date: '2026-10-20', description: 'Cafe Example', categoryId: EATING_OUT }),
]

const model = buildExpenseModel(
  makeDataset({
    categories: ['Eating out', 'Groceries', 'Subscriptions', 'Bills', 'Pay'].map((name, i) => ({
      id: i + 1,
      name,
      monthlyBudgetCents: 0,
      sortOrder: i,
      active: true,
    })),
    accounts: [{ id: 1, name: 'Main Debit', kind: 'debit', settlement: 'immediate', active: true }],
    transactions: ledger,
  }),
)
const merchants = buildMerchantIndex(ledger, '2026-11-30')
const series = seriesFromTransactions(ledger)
const ctx: NoticeContext = {
  categories: new Map(model.dataset.categories.map((c) => [c.id, c.name])),
  accounts: new Set([1]),
  rolloverDay: model.dataset.settings.budgetRolloverDay,
}
const oldGym = groupTransactions([...ledger]).find((g) => g.label === 'Old Gym')!
const GYM_STOPPED: StoppedSeries = { [groupKeyString(oldGym.key)]: { after: '2026-10-20' } }

/** A wording the person has added payments from before. */
const KNOWN_WORDING = {
  accepts: 3,
  amountSlot: null,
  amountMark: null,
  type: null,
  typeStreak: 0,
  accountId: null,
  ignoredAt: null,
}

/** One row of capture's memory of a bank name: `votes` saves as `description`, at one price or at any. */
const saved = (
  description: string,
  categoryId: number,
  votes: number,
  amountCents: number = ANY_AMOUNT,
): MerchantRow => ({ description, categoryId, votes, amountCents, lastSeen: '2026-10-30T10:00:00.000Z' })

interface Payment {
  bankText: string
  cents: number
  /** The day of November 2026 it was paid. */
  day: number
  type?: SuggestedType
  /** What capture remembers of this bank name. */
  memory?: MerchantRow[]
  /** What it remembers under other spellings of the same shop. */
  otherSpellings?: MerchantRow[]
  stopped?: StoppedSeries
}

function shown(p: Payment) {
  const localDate = `2026-11-${String(p.day).padStart(2, '0')}`
  const type = p.type ?? 'expense'
  const rec = makeRecommendation({
    merchantRaw: p.bankText,
    amountCents: p.cents,
    localDate,
    occurredAt: `${localDate}T09:41:07+01:00`,
    createdAt: `${localDate}T08:41:08.000Z`,
    suggestedType: type,
    suggestion: suggestFor(
      { amountCents: p.cents, accountId: 1, suggestedType: type, slots: [] },
      KNOWN_WORDING,
      p.memory ?? [],
      p.otherSpellings ?? [],
    ),
  })
  const hint = seriesHintsOf([rec], model, merchants, p.stopped ?? {}).get(rec.id)
  const view = describeRecommendation(rec, model, merchants, hint)
  const { verdict } = paymentNotices([rec], ctx, series)[0]!
  return {
    name: rowTitle(view).text,
    note: rowNote(view, 'sheet', '2026-11-30').text,
    button: rowButton(view),
    notification: verdict.ready ? 'ready' : verdict.reason,
    offered: (view.names?.options ?? []).map((o) => (o.detail ? `${o.description} · ${o.detail}` : o.description)),
  }
}

/** The four things every case pins. What the form offers is pinned apart, for the cases that offer anything. */
type Shown = Omit<ReturnType<typeof shown>, 'offered'>

const musicBoxOnce = [saved('MusicBox', SUBSCRIPTIONS, 1), saved('MusicBox', SUBSCRIPTIONS, 1, 1099)]
const musicBoxSettled = [saved('MusicBox', SUBSCRIPTIONS, 2), saved('MusicBox', SUBSCRIPTIONS, 2, 1099)]

const CASES: Array<[string, Payment, Shown]> = [
  [
    'a shop saved the same way three times',
    { bankText: 'CORNER MARKET 0042', cents: 2340, day: 14, memory: [saved('Corner Market', GROCERIES, 3)] },
    { name: 'Corner Market', note: 'Groceries', button: 'add', notification: 'ready' },
  ],
  [
    'a shop saved once',
    { bankText: 'CORNER MARKET 0042', cents: 2340, day: 14, memory: [saved('Corner Market', GROCERIES, 1)] },
    { name: 'Corner Market', note: 'Saved once', button: 'review', notification: 'saved-once' },
  ],
  [
    'the first payment under a bank name',
    { bankText: 'NEW PLACE', cents: 1200, day: 14 },
    { name: 'NEW PLACE', note: 'No category', button: 'review', notification: 'no-category' },
  ],
  [
    'a shop only ever typed by hand, twice',
    { bankText: 'CAFE EXAMPLE 0042', cents: 380, day: 14 },
    { name: 'Cafe Example', note: 'Eating out', button: 'add', notification: 'no-category' },
  ],
  [
    'two subscriptions under one bank name: the cheaper one is due, the name was saved once as the other',
    { bankText: 'STREAMCO BILL', cents: 349, day: 5, memory: musicBoxOnce },
    { name: 'PhotoVault', note: 'Monthly, due 5 Nov', button: 'review', notification: 'monthly' },
  ],
  [
    'the same, after the cheaper one was once saved under the other name by mistake',
    {
      bankText: 'STREAMCO BILL',
      cents: 349,
      day: 5,
      memory: [
        saved('MusicBox', SUBSCRIPTIONS, 3),
        saved('MusicBox', SUBSCRIPTIONS, 2, 1099),
        saved('MusicBox', SUBSCRIPTIONS, 1, 349),
      ],
    },
    { name: 'PhotoVault', note: 'Monthly, due 5 Nov', button: 'review', notification: 'monthly' },
  ],
  [
    'a subscription at its usual price on its day, saved under its own name before',
    { bankText: 'STREAMCO BILL', cents: 1099, day: 18, memory: musicBoxSettled },
    { name: 'MusicBox', note: 'Monthly, due 18 Nov', button: 'add', notification: 'ready' },
  ],
  [
    'a subscription whose price went up, on its own day, fitting no other',
    { bankText: 'STREAMCO BILL', cents: 1299, day: 18, memory: musicBoxSettled },
    { name: 'MusicBox', note: 'Usually 10,99\u00a0€', button: 'review', notification: 'other-price' },
  ],
  [
    "a price that is another subscription's, while the remembered one is due as well",
    {
      bankText: 'STREAMCO BILL',
      cents: 349,
      day: 6,
      memory: [saved('NewsDaily', SUBSCRIPTIONS, 2), saved('NewsDaily', SUBSCRIPTIONS, 2, 499)],
    },
    { name: 'NewsDaily', note: 'Which monthly bill?', button: 'review', notification: 'which-monthly' },
  ],
  [
    'a monthly charge saved under a name that is no series of its own',
    { bankText: 'VIDEOCO', cents: 799, day: 10, memory: [saved('Video Basic', SUBSCRIPTIONS, 2)] },
    { name: 'Video Max', note: 'Monthly, due 10 Nov', button: 'review', notification: 'monthly' },
  ],
  [
    'a charge that fits a series the person stopped',
    { bankText: 'GYM CLUB', cents: 2500, day: 20, stopped: GYM_STOPPED },
    { name: 'GYM CLUB', note: 'No category', button: 'review', notification: 'monthly' },
  ],
  [
    'a bill whose amount changes every month',
    { bankText: 'ENERGY CO', cents: 5990, day: 8, memory: [saved('Energy Co', BILLS, 3)] },
    { name: 'Energy Co', note: 'Bills', button: 'add', notification: 'ready' },
  ],
  [
    'a membership at its usual price on its day',
    {
      bankText: 'FOODDASH',
      cents: 599,
      day: 12,
      memory: [saved('FoodDash Club', SUBSCRIPTIONS, 2), saved('FoodDash Club', SUBSCRIPTIONS, 2, 599)],
    },
    { name: 'FoodDash Club', note: 'Monthly, due 12 Nov', button: 'add', notification: 'ready' },
  ],
  [
    'an order from the shop whose name was only saved for its membership',
    {
      bankText: 'FOODDASH',
      cents: 2790,
      day: 21,
      memory: [saved('FoodDash Club', SUBSCRIPTIONS, 2), saved('FoodDash Club', SUBSCRIPTIONS, 2, 599)],
    },
    { name: 'FoodDash Club', note: 'Usually 5,99\u00a0€', button: 'review', notification: 'other-price' },
  ],
  [
    'an order under the bank name the membership was typed by hand as',
    { bankText: 'FOODDASH CLUB', cents: 2790, day: 21 },
    { name: 'FoodDash Club', note: 'Usually 5,99\u00a0€', button: 'review', notification: 'no-category' },
  ],
  [
    'a shop saved under two names, neither ahead',
    {
      bankText: 'FOODDASH',
      cents: 1850,
      day: 21,
      memory: [saved('FoodDash lunch', EATING_OUT, 1), saved('FoodDash dinner', EATING_OUT, 1)],
    },
    { name: 'FoodDash dinner', note: '2 names used before', button: 'review', notification: 'mixed-description' },
  ],
  [
    'a shop saved before under another spelling of its bank name',
    { bankText: 'PAYCO*BAKERY NORTE', cents: 420, day: 14, otherSpellings: [saved('Bakery', EATING_OUT, 3)] },
    { name: 'Bakery', note: 'New spelling', button: 'review', notification: 'new-spelling' },
  ],
  [
    'a new spelling of a bank name whose other spelling was saved as a subscription that is due too, on the day another is due',
    {
      bankText: 'PAYCO*STREAMCO BILL',
      cents: 349,
      day: 6,
      otherSpellings: [saved('NewsDaily', SUBSCRIPTIONS, 2), saved('NewsDaily', SUBSCRIPTIONS, 2, 499)],
    },
    { name: 'PhotoVault', note: 'Monthly, due 5 Nov', button: 'review', notification: 'monthly' },
  ],
  [
    'a shop saved under two names under another spelling, neither ahead',
    {
      bankText: 'PAYCO*FOODDASH',
      cents: 1850,
      day: 21,
      otherSpellings: [saved('FoodDash lunch', EATING_OUT, 1), saved('FoodDash dinner', EATING_OUT, 1)],
    },
    { name: 'PAYCO*FOODDASH', note: '2 names used before', button: 'review', notification: 'no-category' },
  ],
  [
    'the same, once this spelling was saved under a name of its own',
    {
      bankText: 'PAYCO*BAKERY NORTE',
      cents: 420,
      day: 14,
      memory: [saved('Bakery north stand', GROCERIES, 1)],
      otherSpellings: [saved('Bakery', EATING_OUT, 3)],
    },
    { name: 'Bakery north stand', note: '2 names used before', button: 'review', notification: 'saved-once' },
  ],
  [
    'the same, with that name of its own saved twice',
    {
      bankText: 'PAYCO*BAKERY NORTE',
      cents: 420,
      day: 14,
      memory: [saved('Bakery north stand', GROCERIES, 2)],
      otherSpellings: [saved('Bakery', EATING_OUT, 3)],
    },
    { name: 'Bakery north stand', note: 'Groceries', button: 'add', notification: 'ready' },
  ],
  [
    'money coming in on the day a monthly payment is due, never saved before',
    { bankText: 'ACME PAYROLL', cents: 185000, day: 25, type: 'income' },
    { name: 'Pay Example', note: 'Monthly, due 25 Nov', button: 'review', notification: 'monthly-in' },
  ],
  [
    'money coming in from a sender saved three times',
    {
      bankText: 'LODGER TRANSFER',
      cents: 30000,
      day: 14,
      type: 'income',
      memory: [saved('Rent share', PAY, 3)],
    },
    { name: 'Rent share', note: 'Pay', button: 'add', notification: 'ready' },
  ],
]

/** The names the add form offers as buttons, for every case that offers any. Picking one saves nothing. */
const OFFERED: Record<string, string[]> = {
  'two subscriptions under one bank name: the cheaper one is due, the name was saved once as the other': [
    'PhotoVault · Monthly, due 5\u00a0Nov',
    'MusicBox · Subscriptions',
  ],
  'the same, after the cheaper one was once saved under the other name by mistake': [
    'PhotoVault · Monthly, due 5\u00a0Nov',
    'MusicBox · Subscriptions',
  ],
  'a new spelling of a bank name whose other spelling was saved as a subscription that is due too, on the day another is due':
    ['PhotoVault · Monthly, due 5\u00a0Nov', 'NewsDaily · Subscriptions'],
  'a monthly charge saved under a name that is no series of its own': [
    'Video Max · Monthly, due 10\u00a0Nov',
    'Video Basic · Subscriptions',
  ],
  'a shop saved under two names, neither ahead': ['FoodDash dinner · Eating out', 'FoodDash lunch · Eating out'],
  'a shop saved under two names under another spelling, neither ahead': [
    'FoodDash dinner · Eating out',
    'FoodDash lunch · Eating out',
  ],
  'the same, once this spelling was saved under a name of its own': [
    'Bakery north stand · Groceries',
    'Bakery · Eating out',
  ],
  'the same, with that name of its own saved twice': ['Bakery north stand · Groceries', 'Bakery · Eating out'],
}

describe('what capture suggests, case by case', () => {
  it.each(CASES)('%s', (name, payment, expected) => {
    const { offered, ...row } = shown(payment)
    expect(row).toEqual(expected)
    expect(offered).toEqual(OFFERED[name] ?? [])
  })

  it('pins what the form offers only for cases in the table', () => {
    const names = new Set(CASES.map(([name]) => name))
    expect(Object.keys(OFFERED).filter((name) => !names.has(name))).toEqual([])
  })
})
