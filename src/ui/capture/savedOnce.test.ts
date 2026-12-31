/**
 * A payment of a shop with one save says so, everywhere the reason shows: the row, the review's sentence, and the
 * notification. "Saved once" names that save when it is all there is; where it is not, "Still learning" or the names
 * in use, and never that the shop is new. Each case runs the whole path a list read takes (`suggestFor` on capture's memory of the bank text,
 * `describeRecommendation`, `paymentNotices`, the words the service worker shows). Invented data.
 */
import { describe, expect, it } from 'vitest'
import type { RecommendationInfo } from '#src/data/recommendationsApi.ts'
import type { CardBill } from '#src/domain/capture/cardBill.ts'
import { ANY_AMOUNT } from '#src/domain/capture/merchants.ts'
import type { NoticeContext } from '#src/domain/capture/notice.ts'
import { paymentNotices } from '#src/domain/capture/noticePage.ts'
import { buildMerchantIndex } from '#src/domain/capture/review.ts'
import { savedOnce, suggestFor, type MerchantRow, type Suggestion } from '#src/domain/capture/suggestion.ts'
import { seriesFromTransactions } from '#src/domain/engine/recurringSeries.ts'
import { makeDataset, makeTransaction } from '#src/testing/factories.ts'
import { makeRecommendation, pushAt } from '#src/testing/reviewKit.ts'
import { notificationOf } from '#src/sw/pushWords.ts'
import type { Transaction } from '#src/types.ts'
import { buildExpenseModel } from '../buildExpenseModel'
import { describeRecommendation } from './reviewFields'
import { rowButton, rowNote, rowTitle } from './reviewRowText'
import { seriesHintsOf } from './reviewSeries'
import { whyReasons } from './reviewWhy'

const GROCERIES = 2
const SUBSCRIPTIONS = 3
const TODAY = '2026-11-30'

/** A monthly charge on the 10th, August to October, and a shop typed by hand once. */
const ledger: Transaction[] = [
  ...['08', '09', '10'].map((month, i) =>
    makeTransaction({
      id: i + 1,
      date: `2026-${month}-10`,
      budgetMonth: `2026-${month}`,
      description: 'Video Max',
      accountId: 1,
      categoryId: SUBSCRIPTIONS,
      amountCents: 799,
    }),
  ),
  makeTransaction({ id: 10, date: '2026-10-21', description: 'Hill Kiosk', categoryId: GROCERIES, amountCents: 300 }),
]

/** The app's model of a ledger, its merchants and series, and what the server knows of the person besides. */
function world(rows: Transaction[]) {
  const model = buildExpenseModel(
    makeDataset({
      categories: ['Eating out', 'Groceries', 'Subscriptions'].map((name, i) => ({
        id: i + 1,
        name,
        monthlyBudgetCents: 0,
        sortOrder: i,
        active: true,
      })),
      accounts: [{ id: 1, name: 'Main Debit', kind: 'debit', settlement: 'immediate', active: true }],
      transactions: rows,
    }),
  )
  const ctx: NoticeContext = {
    categories: new Map(model.dataset.categories.map((c) => [c.id, c.name])),
    accounts: new Set([1]),
    rolloverDay: 1,
  }
  return { model, merchants: buildMerchantIndex(rows, TODAY), series: seriesFromTransactions(rows), ctx }
}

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

/** `votes` saves as `description` at one price, or at any. */
const saved = (
  description: string,
  votes: number,
  amountCents: number = ANY_AMOUNT,
): MerchantRow => ({ description, categoryId: GROCERIES, votes, amountCents, lastSeen: '2026-11-04T10:00:00.000Z' })

/** What one save writes: a vote at any price and one at the price paid. */
const oneSave = (
  description: string,
  cents: number,
) => [saved(description, 1), saved(description, 1, cents)]

interface Payment {
  bankText: string | null
  cents?: number
  day?: number
  memory?: MerchantRow[]
  otherSpellings?: MerchantRow[]
  /** Anything else of the list's row: a different push day, a card bill. */
  over?: Partial<RecommendationInfo>
  /** The type the wording learned. */
  learned?: string
  /** A suggestion as an older server sent it, in place of the one worked out from `memory`. */
  suggestion?: Suggestion
  /** The person's rows, when not the ledger above. */
  rows?: Transaction[]
}

function shown(p: Payment) {
  const cents = p.cents ?? 580
  const localDate = `2026-11-${String(p.day ?? 12).padStart(2, '0')}`
  const rec = makeRecommendation({
    merchantRaw: p.bankText,
    amountCents: cents,
    localDate,
    occurredAt: `${localDate}T09:41:07+01:00`,
    createdAt: `${localDate}T08:41:08.000Z`,
    suggestion:
      p.suggestion ??
      suggestFor(
        { amountCents: cents, accountId: 1, suggestedType: 'expense', slots: [] },
        { ...KNOWN_WORDING, type: p.learned ?? null },
        p.memory ?? [],
        p.otherSpellings ?? [],
      ),
    ...p.over,
  })
  const { model, merchants, series, ctx } = world(p.rows ?? ledger)
  const hint = seriesHintsOf([rec], model, merchants, {}).get(rec.id)
  const view = describeRecommendation(rec, model, merchants, hint)
  const notice = paymentNotices([rec], ctx, series)[0]!
  const reason = notice.verdict.ready ? null : notice.verdict.reason
  const words = notificationOf(
    {
      kind: 'payment',
      id: rec.id,
      url: '/',
      merchant: notice.name,
      ready: notice.verdict.ready,
      ...(reason ? { reason } : {}),
    },
    'en-GB',
  )
  return {
    name: rowTitle(view).text,
    note: rowNote(view, 'sheet', TODAY).text,
    button: rowButton(view),
    why: whyReasons(view, TODAY),
    notification: reason ?? 'ready',
    lockScreen: words.options.body,
    view,
  }
}

const ONCE = 'you have saved this merchant only once, as Green Grocer'
const PROMISE = '. Save it once more and the next one can be added with one tap'
const FIRST = "you have not saved anything under the bank's name for this shop yet"
const LEARNING = "Keel is still learning this shop's notifications"
const TWO_WAYS = 'you have named this merchant in more than one way'

describe('a merchant saved once', () => {
  it('with no save at all is still new: the row, the sentence and the notification say so as before', () => {
    const p = shown({ bankText: 'FRESH FIELDS 0042' })
    expect(p.view.reasons).toEqual(['no-category', 'new-merchant'])
    expect(p.note).toBe('No category')
    expect(p.why).toEqual(['it has no category yet', FIRST])
    expect(p.notification).toBe('no-category')
  })

  it('saved once under the name shown says so in each place, and promises one tap after one more save', () => {
    const p = shown({ bankText: 'GREEN GROCER 0042', memory: oneSave('Green Grocer', 629) })
    expect(p).toMatchObject({ name: 'Green Grocer', note: 'Saved once', button: 'review', notification: 'saved-once' })
    expect(p.why).toEqual([ONCE + PROMISE])
    expect(p.lockScreen).toBe('Needs a look: saved once')
  })

  it('saved once from a wording that learned a refund promises no one tap, and after a second save has none', () => {
    const refund = 'a message like this one was saved as a refund before. If you paid this, choose Expense'
    const once = shown({ bankText: 'GREEN GROCER 0042', learned: 'refund', memory: oneSave('Green Grocer', 629) })
    expect(once).toMatchObject({ note: 'Is it a refund?', button: 'review', notification: 'refund' })
    expect(once.why).toEqual([ONCE, refund])
    const twice = shown({ bankText: 'GREEN GROCER 0042', learned: 'refund', memory: [saved('Green Grocer', 2)] })
    expect(twice).toMatchObject({ note: 'Is it a refund?', button: 'review', notification: 'refund', why: [refund] })
    expect(twice.lockScreen).toBe('Needs a look: is it a refund?')
  })

  it('saved once and typed by hand never: the save the server remembers is the one named', () => {
    const p = shown({ bankText: 'GREEN GROCER 0042', cents: 629, memory: oneSave('Green Grocer', 629) })
    expect(p.note).toBe('Saved once')
    expect(p.why).toEqual([ONCE + PROMISE])
  })

  it('typed by hand once, then saved, then saved again: says only what is true, and keeps its promise', () => {
    const typed = makeTransaction({ id: 20, date: '2026-09-02', description: 'Corner Kiosk', categoryId: GROCERIES })
    const savedRow = (
      id: number,
      date: string,
    ) => ({ ...typed, id, date })
    // One row typed by hand, never saved from a push. Saving this one is the server's first save, not its second, so
    // it is not called saved once and nothing is promised.
    const first = shown({ bankText: 'CORNER KIOSK 7', rows: [...ledger, typed] })
    expect(first).toMatchObject({ name: 'Corner Kiosk', note: 'Still learning', button: 'review' })
    expect(first.why).toEqual([LEARNING])
    // Saved: the server has its first save, and the ledger two rows of the merchant. "Only once" would be untrue.
    const second = shown({
      bankText: 'CORNER KIOSK 7',
      memory: oneSave('Corner Kiosk', 580),
      rows: [...ledger, typed, savedRow(21, '2026-11-12')],
    })
    expect(second).toMatchObject({ note: 'Still learning', button: 'review' })
    expect(second.why).toEqual([LEARNING])
    // Saved again: two saves under one name, and one tap adds the next.
    const third = shown({
      bankText: 'CORNER KIOSK 7',
      memory: [saved('Corner Kiosk', 2), saved('Corner Kiosk', 2, 580)],
      rows: [...ledger, typed, savedRow(21, '2026-11-12'), savedRow(22, '2026-11-20')],
    })
    expect(third).toMatchObject({ note: 'Groceries', button: 'add', notification: 'ready' })
  })

  it('saved once from a push, with that save in the ledger: says so and promises one tap, and the promise comes true', () => {
    const row = makeTransaction({ id: 30, date: '2026-11-04', description: 'Green Grocer', categoryId: GROCERIES })
    const once = shown({ bankText: 'GREEN GROCER 0042', memory: oneSave('Green Grocer', 629), rows: [...ledger, row] })
    expect(once).toMatchObject({ note: 'Saved once', notification: 'saved-once' })
    expect(once.why).toEqual([ONCE + PROMISE])
    const twice = shown({
      bankText: 'GREEN GROCER 0042',
      memory: [saved('Green Grocer', 2), saved('Green Grocer', 1, 629), saved('Green Grocer', 1, 580)],
      rows: [...ledger, row, { ...row, id: 31, date: '2026-11-12' }],
    })
    expect(twice).toMatchObject({ note: 'Groceries', button: 'add', notification: 'ready' })
  })

  it('never names a name lent by another spelling of the shop', () => {
    const p = shown({ bankText: 'GREEN GROCER NORTE', otherSpellings: [saved('Green Grocer', 1)] })
    expect(p.view.reasons).toContain('new-spelling')
    expect(p.view.reasons).not.toContain('saved-once')
    expect(p.note).toBe('New spelling')
    expect(p.notification).toBe('new-spelling')
  })

  it('never names the one save when a monthly series names the payment instead', () => {
    // Saved once as "Streaming", but the charge is Video Max's, due that day: the series fills the payment.
    const p = shown({
      bankText: 'VIDEOMAX SUBS',
      cents: 799,
      day: 10,
      memory: [{ ...saved('Streaming', 1), categoryId: SUBSCRIPTIONS }],
    })
    expect(p.name).toBe('Video Max')
    expect(p.view.reasons).not.toContain('saved-once')
    expect(p.why).toEqual([
      'you added it as Streaming before, so it may have been renamed',
      'it was matched to a monthly payment for the first time',
    ])
    expect(p.notification).toBe('monthly')
  })

  it('says nothing of still learning when a monthly series names the payment', () => {
    // Without the list of names nothing says the one save is all there is.
    const { names, ...older } = suggestFor(
      { amountCents: 799, accountId: 1, suggestedType: 'expense', slots: [] },
      KNOWN_WORDING,
      [{ ...saved('Streaming', 1), categoryId: SUBSCRIPTIONS }],
    )
    expect(names).toBeDefined()
    const p = shown({ bankText: 'VIDEOMAX SUBS', cents: 799, day: 10, suggestion: older })
    expect(p.name).toBe('Video Max')
    expect(p.view.reasons).toEqual([])
  })

  it('never says "saved once" of one save at this price when the bank text has a settled name at any price', () => {
    // Saved four times as Market Hall, once at 5,80 as Market Hall Cafe: the price's own name is shown, from one
    // save of five.
    const p = shown({
      bankText: 'MARKET HALL',
      memory: [saved('Market Hall', 4), saved('Market Hall Cafe', 1), saved('Market Hall Cafe', 1, 580)],
    })
    expect(p).toMatchObject({ name: 'Market Hall Cafe', note: '2 names used before', button: 'review' })
    expect(p.why).toEqual([TWO_WAYS])
    expect(p.lockScreen).toBe('Needs a look: name not settled')
  })

  it('typed by hand for long under one name and saved once under another: named in more than one way', () => {
    const typed = [1, 2, 3].map((i) =>
      makeTransaction({ id: 40 + i, date: `2026-10-0${i}`, description: 'Noodle Bar', categoryId: GROCERIES }),
    )
    const p = shown({
      bankText: 'NOODLE BAR X7Q2',
      memory: oneSave('Noodle dinner', 1500),
      rows: [...ledger, ...typed],
    })
    expect(p).toMatchObject({ name: 'Noodle dinner', note: 'Name not settled', button: 'review' })
    expect(p.why).toEqual([TWO_WAYS])
  })

  it('typed by hand once under one name and saved once under another: two names, so never "only once"', () => {
    const typed = makeTransaction({ id: 45, date: '2026-10-02', description: 'Noodle Bar', categoryId: GROCERIES })
    const p = shown({ bankText: 'NOODLE BAR X7Q2', memory: oneSave('Noodle dinner', 1500), rows: [...ledger, typed] })
    expect(p).toMatchObject({ name: 'Noodle dinner', note: 'Name not settled', button: 'review' })
    expect(p.why).toEqual([TWO_WAYS])
  })

  it('counts a name of another spelling as no second name, since that shop may be another company’s', () => {
    const typed = [1, 2].map((i) =>
      makeTransaction({ id: 50 + i, date: `2026-10-0${i}`, description: 'Corner Kiosk', categoryId: GROCERIES }),
    )
    const p = shown({
      bankText: 'CORNER KIOSK 7',
      memory: oneSave('Corner Kiosk', 580),
      otherSpellings: [saved('Taxi', 4)],
      rows: [...ledger, ...typed],
    })
    expect(p.note).toBe('2 names used before')
    expect(p.why).toEqual([LEARNING])
  })

  it('is never called new for one typed row beside a name of another spelling', () => {
    const p = shown({ bankText: 'HILL KIOSK 3', otherSpellings: [saved('Kiosk up the hill', 2)] })
    expect(p).toMatchObject({ name: 'Hill Kiosk', note: 'Still learning', button: 'review' })
    expect(p.why).toEqual([LEARNING])
  })

  it('is new where only other spellings of the shop were saved, and they disagree on its name', () => {
    const p = shown({ bankText: 'GREEN GROCER NORTE', otherSpellings: [saved('Lunch', 1), saved('Dinner', 1)] })
    expect(p.note).toBe('2 names used before')
    expect(p.why).toEqual(['it has no category yet', FIRST])
  })

  it('is never called new for a suggestion from a server that does not list the names saved', () => {
    const { names, ...older } = suggestFor(
      { amountCents: 580, accountId: 1, suggestedType: 'expense', slots: [] },
      KNOWN_WORDING,
      oneSave('Green Grocer', 629),
    )
    expect(names).toBeDefined()
    const p = shown({ bankText: 'GREEN GROCER 0042', suggestion: older })
    expect(p.note).toBe('Still learning')
    expect(p.why).toEqual([LEARNING])
    expect(p.lockScreen).toBe('Needs a look: still learning')
  })

  it('saved twice under two names is not settled, as before', () => {
    const p = shown({ bankText: 'GREEN GROCER 0042', memory: [saved('Green Grocer', 1), saved('Veg Stall', 1)] })
    expect(p.view.reasons).toEqual(['mixed-description'])
    expect(p.note).toBe('2 names used before')
    expect(p.notification).toBe('mixed-description')
  })

  it.each([2, 5])('saved %i times under one name is added with one tap, as before', (votes) => {
    const p = shown({ bankText: 'GREEN GROCER 0042', memory: [saved('Green Grocer', votes)] })
    expect(p).toMatchObject({ note: 'Groceries', button: 'add', notification: 'ready' })
  })

  it('a payment with no merchant in its text says so, saved or not', () => {
    const p = shown({ bankText: 'Example Bank alert: 5,80 EUR today', memory: oneSave('Green Grocer', 629) })
    expect(p.view.reasons).toContain('no-merchant')
    expect(p.view.reasons).not.toContain('saved-once')
    expect(p.notification).toBe('no-merchant')
  })

  it('announced for a later day: the row and notification say announced, and the sentence names the save without a promise', () => {
    const p = shown({
      bankText: 'GREEN GROCER 0042',
      day: 23,
      memory: oneSave('Green Grocer', 629),
      over: { occurredAt: pushAt(2026, 11, 19, 10, 2) },
    })
    expect(p.note).toBe('Announced')
    expect(p.notification).toBe('announced')
    expect(p.why).toEqual([
      'the bank announced it for Mon 23 Nov, and its charge may still come in a notice of its own',
      ONCE,
    ])
  })

  it('that may be a card bill: the row and notification ask about the bill, and the sentence makes no promise', () => {
    const cardBill: CardBill = {
      looked: true,
      remembered: null,
      moneyLeft: false,
      cards: [
        {
          accountId: 5,
          name: 'Card',
          toPay: { yearMonth: '2026-10', totalCents: 580 },
          paid: null,
          byName: true,
          amountNear: null,
        },
      ],
    }
    const p = shown({ bankText: 'GREEN GROCER 0042', memory: oneSave('Green Grocer', 629), over: { cardBill } })
    expect(p.note).toBe('Card bill payment?')
    expect(p.notification).toBe('card-bill')
    expect(p.why).toEqual(['it may be a card bill', ONCE])
  })

  it('with another reason beside it, names the save and makes no promise', () => {
    const p = shown({ bankText: 'GREEN GROCER 0042', memory: oneSave('Green Grocer', 629), over: { currency: 'USD' } })
    expect(p.note).toBe('Not in euros')
    expect(p.why).toEqual(['it is not in euros', ONCE])
  })
})

describe('savedOnce', () => {
  const one = suggestFor(
    { amountCents: 580, accountId: 1, suggestedType: 'expense', slots: [] },
    KNOWN_WORDING,
    oneSave('Green Grocer', 629),
  )

  it('is true for the one save of a bank text, under the description', () => {
    expect(savedOnce(one)).toBe(true)
  })

  it('is false where the one name saved is not the description', () => {
    expect(
      savedOnce({ ...one, names: { shown: [{ description: 'Veg', categoryId: 2, exact: true }], total: 1 } }),
    ).toBe(false)
  })

  it('is false for no description, for two votes, and for a name from another spelling', () => {
    expect(savedOnce({ ...one, description: null })).toBe(false)
    expect(savedOnce({ ...one, sightings: 2 })).toBe(false)
    expect(savedOnce({ ...one, otherSpelling: true })).toBe(false)
  })
})
