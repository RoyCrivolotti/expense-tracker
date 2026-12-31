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
import { shiftDay } from '#src/domain/capture/reviewDates.ts'
import type { Suggestion } from '#src/domain/capture/suggestion.ts'
import { groupKeyString, groupTransactions } from '#src/domain/engine/recurringDetect.ts'
import { seriesFromTransactions } from '#src/domain/engine/recurringSeries.ts'
import { makeDataset, makeTransaction } from '#src/testing/factories.ts'
import { makeRecommendation, makeSeriesModel } from '#src/testing/reviewKit.ts'
import { buildExpenseModel } from '../buildExpenseModel'
import { describeRecommendation } from './reviewFields'
import { transactionOf } from './reviewSent'
import { rowButton, rowNote, rowWhen } from './reviewRowText'
import { seriesHintsOf } from './reviewSeries'
import { whyReasons } from './reviewWhy'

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

  it.each([
    [
      'is not due itself: the charge that is due names it',
      'Index Plan',
      'monthly',
      'Monthly, due 10 Nov',
      'Video Stream',
    ],
    ['is due the same week: the person picks', 'Music Plan', 'which-monthly', 'Which monthly bill?', 'Music Plan'],
  ] as Array<[string, string, NoticeReason, string, string]>)(
    'asks for a look when the person’s name for it is another live series that %s',
    (_name, description, reason, note, shown) => {
      const [[notice, view]] = both([push({}, { description, categoryId: 2 })]) as [Pair]
      expect(rowButton(view)).toBe('review')
      expect(rowNote(view, 'sheet', '2026-11-30').text).toBe(note)
      expect(view.description).toBe(shown)
      expect(notice.name).toBe(shown)
      expect(notice.verdict).toEqual({ ready: false, reason })
    },
  )

  it('asks for a look either way where the person’s name for it is a series they stopped on the device', () => {
    const rec = push({}, { description: 'Music Plan', categoryId: 2 })
    const stopped = { [groupKeyString(musicPlan.key)]: { after: musicPlan.dates.at(-1)! } }
    const hint = seriesHintsOf([rec], model, merchants, stopped).get(rec.id)
    const view = describeRecommendation(rec, model, merchants, hint)
    // A stopped series is no rival: the name is read as the old name of the one that fits.
    expect(view.hint?.kind).toBe('renamed')
    expect(rowButton(view)).toBe('review')
    // The server cannot know of the stop, so it asks which of the two, and neither side offers a tap.
    expect(paymentNotices([rec], ctx, series)[0]?.verdict).toEqual({ ready: false, reason: 'which-monthly' })
  })
})

describe('a payment that fits a monthly refund', () => {
  // Paid back on the 18th of each month up to October. The wording itself learned income.
  const back = ['08', '09', '10'].map((month, i) =>
    makeTransaction({
      id: 910 + i,
      date: `2026-${month}-18`,
      budgetMonth: `2026-${month}`,
      description: 'Travel Pass',
      accountId: 1,
      categoryId: 2,
      amountCents: 3100,
      type: 'refund',
    }),
  )
  const withRefunds = buildExpenseModel(
    makeDataset({ ...model.dataset, transactions: [...model.dataset.transactions, ...back] }),
  )
  const all = withRefunds.dataset.transactions

  it('asks whether it is one on the row and the lock screen, and says where the refund came from', () => {
    const rec = push({ localDate: '2026-11-18' }, { description: 'Films', amountCents: 3100, type: 'income' })
    const index = buildMerchantIndex(all, '2026-11-18')
    const hint = seriesHintsOf([rec], withRefunds, index, {}).get(rec.id)
    const view = describeRecommendation(rec, withRefunds, index, hint)
    expect(view).toMatchObject({ description: 'Travel Pass', type: 'refund', filled: true })
    expect(rowButton(view)).toBe('review')
    expect(rowNote(view, 'sheet', '2026-11-30').text).toBe('Is it a refund?')
    expect(whyReasons(view, '2026-11-18').slice(-2)).toEqual([
      'it was matched to a monthly payment for the first time',
      'that one was saved as a refund before. If you paid this, choose Expense',
    ])
    expect(paymentNotices([rec], ctx, seriesFromTransactions(all))[0]?.verdict).toEqual({
      ready: false,
      reason: 'refund',
    })
  })
})

describe('a payment named as a monthly charge of one fixed price, at another price', () => {
  it('is reviewed on the row, which says the usual price, and is not called ready', () => {
    const order = push({ localDate: '2026-11-21' }, { description: 'Video Stream', categoryId: 2, amountCents: 4520 })
    const [[notice, view]] = both([order]) as [Pair]
    expect(rowButton(view)).toBe('review')
    expect(rowNote(view, 'sheet', '2026-11-30').text).toBe('Usually 12,99\u00a0€')
    expect(view.description).toBe('Video Stream')
    expect(notice).toMatchObject({ name: 'Video Stream', verdict: { ready: false, reason: 'other-price' } })
  })

  it('is ready on both again from the month after a new price was saved', () => {
    // November's charge came at 14,99 and was saved under the series' name, so 14,99 is the series' price now.
    const rise = makeTransaction({
      id: 900,
      date: '2026-11-10',
      budgetMonth: '2026-11',
      description: 'Video Stream',
      accountId: 1,
      categoryId: 2,
      amountCents: 1499,
    })
    const after = buildExpenseModel(
      makeDataset({ ...model.dataset, transactions: [...model.dataset.transactions, rise] }),
    )
    const index = buildMerchantIndex(after.dataset.transactions, '2026-12-14')
    const december = push(
      { localDate: '2026-12-10' },
      { description: 'Video Stream', categoryId: 2, amountCents: 1499 },
    )
    const view = describeRecommendation(
      december,
      after,
      index,
      seriesHintsOf([december], after, index, {}).get(december.id),
    )
    expect(rowButton(view)).toBe('add')
    const [notice] = paymentNotices([december], ctx, seriesFromTransactions(after.dataset.transactions))
    expect(notice?.verdict).toEqual({ ready: true, type: 'expense', category: 'Groceries' })
    // An order under that name the same month is still held: two of the three newest charges are the old price.
    const other = push({ localDate: '2026-12-20' }, { description: 'Video Stream', categoryId: 2, amountCents: 4520 })
    const [held] = paymentNotices([other], ctx, seriesFromTransactions(after.dataset.transactions))
    const row = describeRecommendation(other, after, index, seriesHintsOf([other], after, index, {}).get(other.id))
    expect(rowButton(row)).toBe('review')
    expect(rowNote(row, 'sheet', '2026-12-30').text).toBe('Usually 12,99\u00a0€')
    expect(held?.verdict).toEqual({ ready: false, reason: 'other-price' })
  })
})

describe('a payment named from another spelling of its shop', () => {
  const elsewhere = { description: 'Bakery', categoryId: 2, sightings: 5, settled: false, otherSpelling: true }

  it('is filled and reviewed on the row, and not called ready', () => {
    const [[notice, view]] = both([push({ localDate: '2026-11-21' }, { ...elsewhere, amountCents: 420 })]) as [Pair]
    expect(rowButton(view)).toBe('review')
    expect(rowNote(view, 'sheet', '2026-11-30').text).toBe('New spelling')
    expect(view.description).toBe('Bakery')
    expect(notice).toMatchObject({ name: 'Bakery', verdict: { ready: false, reason: 'new-spelling' } })
  })

  it('never argues with the monthly charge that is due: a lent name that is another due series asks nothing', () => {
    // Music Plan is due the same week as Video Stream; saved under this exact text it would ask "Which monthly bill?".
    const lent = { ...elsewhere, description: 'Music Plan' }
    const [[notice, view]] = both([push({}, lent)]) as [Pair]
    expect(view.hint?.kind).toBe('series')
    expect(view.description).toBe('Video Stream')
    expect(rowNote(view, 'sheet', '2026-11-30').text).toBe('Monthly, due 10 Nov')
    expect(notice).toMatchObject({ name: 'Video Stream', verdict: { ready: false, reason: 'monthly' } })
    const [[, own]] = both([push({}, { ...lent, otherSpelling: false })]) as [Pair]
    expect(own.hint?.kind).toBe('choose')
  })

  it('is not asked about as the old name of the series it fits', () => {
    const [[, view]] = both([push({}, { ...elsewhere, description: 'Films' })]) as [Pair]
    expect(view.hint?.kind).toBe('series')
    const [[, own]] = both([push({}, { ...elsewhere, description: 'Films', otherSpelling: false })]) as [Pair]
    expect(own.hint?.kind).toBe('renamed')
  })

  it('is still named by a monthly series it fits, which says what it is', () => {
    const [[notice, view]] = both([push({}, { ...elsewhere, description: 'Films' })]) as [Pair]
    expect(rowNote(view, 'sheet', '2026-11-30').text).toBe('Monthly, due 10 Nov')
    expect(view.reasons).not.toContain('new-spelling')
    expect(notice).toMatchObject({ name: 'Video Stream', verdict: { ready: false, reason: 'monthly' } })
  })
})

describe('the names a shop was saved under before', () => {
  const names = {
    shown: [
      { description: 'Films', categoryId: 1, exact: true },
      { description: 'Cinema', categoryId: 2, exact: false },
    ],
    total: 2,
  }

  it.each([
    ['a settled name, ready for one tap', { amountCents: 1250 }, 'add'],
    ['a name saved once', { amountCents: 1250, sightings: 1, settled: false }, 'review'],
    ['a payment a monthly series fills', {}, 'review'],
  ] as Array<[string, Partial<Suggestion>, string]>)(
    'change neither the row’s button nor the notification’s answer: %s',
    (_name, s, button) => {
      const localDate = s.amountCents === 1250 ? '2026-11-21' : '2026-11-11'
      const [[plain, plainView]] = both([push({ localDate }, s)]) as [Pair]
      const [[listed, listedView]] = both([push({ localDate }, { ...s, names })]) as [Pair]
      expect(rowButton(listedView)).toBe(button)
      expect(rowButton(plainView)).toBe(button)
      // The one change they may make is to word: the one save they show is named, where without them it is not.
      const saved = (r: string) => (r === 'saved-once' ? 'still-learning' : r)
      expect(listed.verdict.ready).toBe(plain.verdict.ready)
      expect(
        listed.verdict.ready ? listed.verdict : { ...listed.verdict, reason: saved(listed.verdict.reason) },
      ).toEqual(plain.verdict)
      expect(listedView.reasons.map(saved)).toEqual(plainView.reasons)
      // Only the form gains something: the names to pick from.
      expect(plainView.names).toBeNull()
      expect(listedView.names?.options.length).toBeGreaterThanOrEqual(2)
    },
  )
})

describe('a payment the bank announced for a later day', () => {
  // Pushed the evening before: as it happened the same payment would be ready, and the row would offer Add.
  const ready = { description: 'Video Stream', categoryId: 2 }

  it('is ready when pushed as it happened, so only the announcement is what stops it', () => {
    const [[notice, view]] = both([push({}, ready)]) as [Pair]
    expect([rowButton(view), notice.verdict.ready]).toEqual(['add', true])
  })

  it.each([
    ['the evening before', '2026-11-10T20:15:00+01:00', 'expense', 'Charges 11 Nov'],
    ['a minute before midnight', '2026-11-10T23:59:00+01:00', 'expense', 'Charges 11 Nov'],
    ['a week ahead', '2026-11-04T08:00:00+01:00', 'expense', 'Charges 11 Nov'],
    ['money coming in', '2026-11-10T20:15:00+01:00', 'income', 'Arrives 11 Nov'],
  ] as const)('is never ready, and both name the day the bank gave: %s', (_name, occurredAt, type, before) => {
    const [[notice, view]] = both([push({ occurredAt }, { ...ready, type })]) as [Pair]
    expect(rowButton(view)).toBe('review')
    expect(transactionOf(view)).toBeNull()
    expect(notice.verdict).toEqual({ ready: false, reason: 'announced', due: '2026-11-11' })
    expect(view.date).toBe('2026-11-11')
    // The note is the same before its day, on it and after it: the day only changes what is counted, and the line
    // under the amount.
    for (const today of ['2026-11-10', '2026-11-11', '2026-11-20'])
      expect(rowNote(view, 'card', today).text).toBe('Announced')
    expect(['2026-11-10', '2026-11-11', '2026-11-20'].map((today) => rowWhen(view, 'card', today))).toEqual([
      before,
      'Today',
      'Wed 11 Nov',
    ])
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
    // A name saved under another spelling of the shop: never one tap, whatever its votes.
    { categoryId: 1, sightings: 3, settled: false, otherSpelling: true },
    // A settled name with a rival listed beside it: the list of names changes nothing about one tap.
    {
      categoryId: 1,
      sightings: 3,
      settled: true,
      names: {
        shown: [
          { description: 'Shown name', categoryId: 1, exact: true },
          { description: 'Rival', categoryId: 2, exact: false },
        ],
        total: 2,
      },
    },
  ]
  const FAR = '2026-12-20'

  /** Every combination of one value from each list. */
  const product = <T>(lists: readonly (readonly T[])[]): T[][] =>
    lists.reduce<T[][]>((rows, list) => rows.flatMap((row) => list.map((value) => [...row, value])), [[]])

  const CARD = { source: 'mybank', digits: '4321' }

  /**
   * One family of the grid: whether the payment is due, whether the bank announced it the evening before, and its type.
   * Each is judged in a test of its own, so no one test carries the whole grid.
   */
  type Family = readonly [due: boolean, announced: boolean, type: (typeof types)[number]]
  const families = product<unknown>([[true, false], [false, true], types]) as unknown as Family[]
  const nameOf = ([due, announced, type]: Family) =>
    `${due ? 'due' : 'not due'}, ${announced ? 'announced' : 'as it happened'}, ${type ?? 'no type'}`

  /**
   * Pages of one payment at each amount, so both sides are asked once a page and not once a payment. The amounts are
   * the charges of different series, so no two payments of a page compete for one charge.
   */
  function generated([due, announced, type]: Family): RecommendationInfo[][] {
    // A card the push showed only matters while no account is known for it.
    const paidWith = [...accounts.map((accountId) => ({ accountId, card: null })), { accountId: null, card: CARD }]
    const grid = product<unknown>([names, paidWith, habits])
    return grid.map(([description, paid, habit]) => {
      const { accountId, card } = paid as (typeof paidWith)[number]
      return amounts.map((amountCents) => {
        const s = { description, amountCents, type, accountId, ...(habit as object) } as Partial<Suggestion>
        const localDate = due ? (DUE[amountCents] ?? '2026-11-11') : FAR
        // Announced: the push came the evening before the day the bank named.
        const occurredAt = announced ? `${shiftDay(localDate, -1)}T20:15:00+01:00` : `${localDate}T09:41:07+01:00`
        return push({ id: `rec-${amountCents}`, localDate, occurredAt, card }, s)
      })
    })
  }

  const COUNTS = ['checked', 'ready', 'fitted', 'asked', 'announced', 'otherPrice', 'otherSpelling'] as const
  type Tally = Record<(typeof COUNTS)[number], number>
  const judged = new Map<string, Tally>()

  /** What stops one tap whatever else is known: an announcement, and a doubt about the name. Each is counted. */
  function cautions(
    notice: Pair[0],
    view: Pair[1],
    add: boolean,
    label: string,
    t: Tally,
  ): void {
    const { rec } = view
    if (rec.occurredAt.slice(0, 10) < rec.localDate) {
      // An announcement is never added by a tap, whatever else the row knows, and both sides name it with its day.
      t.announced += 1
      expect(add, label).toBe(false)
      expect(notice.verdict, label).toEqual({ ready: false, reason: 'announced', due: rec.localDate })
      expect(rowNote(view, 'card', '2026-11-01').text, label).toBe('Announced')
    }
    // A doubt about the name is raised on both sides: an unusual price, another spelling.
    if (!notice.verdict.ready && notice.verdict.reason === 'other-price') {
      t.otherPrice += 1
      expect(view.reasons, label).toContain('other-price')
    }
    if (rec.suggestion?.otherSpelling) {
      t.otherSpelling += 1
      expect(notice.verdict.ready, label).toBe(false)
      expect(add, label).toBe(false)
    }
  }

  /** Every payment of one family as the lock screen and the row read it, checked once and counted. */
  function judge(family: Family): Tally {
    const known = judged.get(nameOf(family))
    if (known) return known
    const t = Object.fromEntries(COUNTS.map((k) => [k, 0])) as Tally
    for (const [notice, view] of generated(family).flatMap(both)) {
      const { rec } = view
      const label = JSON.stringify({ ...rec.suggestion, localDate: rec.localDate, card: rec.card })
      t.checked += 1
      if (view.hint) t.fitted += 1
      const add = rowButton(view) === 'add'
      cautions(notice, view, add, label, t)
      // With nothing stopped on the device and one payment of each price, the two know the same things.
      if (notice.verdict.ready !== add) {
        expect.fail(`lock screen ${notice.verdict.ready ? 'ready' : 'asks'}, row ${rowButton(view)}: ${label}`)
      }
      // Ready or not, both call the payment by one name: a series that fills it, else the person's own, else the
      // bank's. Except where the row knows another payment of the page took the charge of the series the person's
      // name points at: it fills from the one left, and the server, which cannot know, asks which and names neither.
      const rivalTaken = view.filled && !notice.verdict.ready && notice.name === rec.suggestion?.description
      if (rivalTaken) t.asked += 1
      else expect(notice.name, label).toBe(view.description)
      if (!notice.verdict.ready) continue
      t.ready += 1
      const saved = transactionOf(view)
      expect(saved, label).toMatchObject({ amountCents: notice.amountCents, type: notice.verdict.type })
      expect(view.categoryName, label).toBe(notice.verdict.category)
    }
    judged.set(nameOf(family), t)
    return t
  }

  it.each(families.map((f) => [nameOf(f), f] as const))(
    'says ready exactly where the row offers Add, names what a tap saves, and doubts a name on both sides: %s',
    (_name, family) => {
      expect(judge(family).checked).toBe(names.length * amounts.length * (accounts.length + 1) * habits.length)
    },
  )

  it('reaches every part of the grid: payments a series fits, one tap adds, a doubt about the name, and the rest', () => {
    const all = families.map(judge)
    const sum = (k: (typeof COUNTS)[number]) => all.reduce((n, t) => n + t[k], 0)
    expect(sum('checked')).toBe(
      names.length * amounts.length * types.length * (accounts.length + 1) * habits.length * 4,
    )
    expect(sum('announced')).toBe(sum('checked') / 2)
    expect(sum('fitted')).toBeGreaterThan(1000)
    expect(sum('ready')).toBeGreaterThan(100)
    expect(sum('asked')).toBeGreaterThan(0)
    expect(sum('asked')).toBeLessThan(sum('fitted') / 10)
    expect(sum('otherPrice')).toBeGreaterThan(0)
    expect(sum('otherSpelling')).toBeGreaterThan(1000)
  })
})
