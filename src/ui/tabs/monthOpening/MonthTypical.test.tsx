/**
 * The Dashboard's chart set against a typical month: which months make it, what the key and the card say of it, and the
 * choice between it and the month before. `MonthOpening.test.tsx` has the chart with the month before chosen.
 */
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  averageMonthlyCents,
  budgetMonthLength,
  computeMonthlyTotals,
  defaultBudgetMonth,
  formatCents,
  resolveMoneyFormat,
  shiftBudgetMonth,
} from '#src/engine/index.ts'
import { installFakeMatchMedia } from '#src/testing/fakeMatchMedia.ts'
import { chartKey as key, drawMonth as draw, spent } from '#src/testing/monthOpeningKit.tsx'
import type { Transaction } from '#src/types.ts'
import { AccountOwnerContext, OWNER_KEYS, ownerKey } from '#src/ui/hooks/accountOwner.ts'
import { DASHBOARD_OPENING_MQ } from '../useDashboardColumns'
import { monthChart } from './monthChartChunk'

let media: ReturnType<typeof installFakeMatchMedia>
beforeAll(async () => {
  media = installFakeMatchMedia()
  await monthChart.ready()
})
beforeEach(() => {
  media.setMatching((query) => query === DASHBOARD_OPENING_MQ)
  vi.useFakeTimers({ toFake: ['Date'] })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  localStorage.clear()
})

const choice = () => screen.queryByRole('radiogroup', { name: 'Compare the month with' })
const chosen = () => within(choice()!).getByRole('radio', { checked: true }).textContent
const choose = (name: string) => fireEvent.click(within(choice()!).getByRole('radio', { name }))
const figures = () =>
  ['Expenses', 'Income', 'Net saving', 'Invested'].map(
    (label) => screen.getByText(label).nextElementSibling!.textContent,
  )

/** A ledger begun long before the months a test is about, so none of them is its first, which is in no average. */
const BEGUN = spent(800, '2023-01-15', 100)

/** January 40,00 (10,00 on the 5th, 30,00 on the 20th) and February 10,00 (6,00 on the 10th, 4,00 on the 28th). */
const TWO = [
  BEGUN,
  spent(1, '2026-01-05', 1_000),
  spent(2, '2026-01-20', 3_000),
  spent(3, '2026-02-10', 600),
  spent(4, '2026-02-28', 400),
  spent(5, '2026-03-02', 250),
]

describe('the month set against a typical month', () => {
  it('names the average and how many months it is of, at the same day while the month is under way', () => {
    draw(TWO, '2026-03', '2026-03-12')
    // By the 12th January had come to 10,00 and February to 6,00.
    expect(key()).toEqual(['March so far 2,50 €', '2-month average by the same day 8,00 €'])
    expect(screen.getByRole('img', { name: 'Spending by day in March, against the 2-month average' })).toBeVisible()
    expect(chosen()).toBe('Average')
  })

  it('names it whole once the month is over, and for a month that has not begun', () => {
    draw(TWO, '2026-03', '2026-05-01')
    expect(key()).toEqual(['March 2,50 €', '2-month average 25,00 €'])
    cleanup()
    // Seen from February, which is under way and no month's spending yet: January alone is no average.
    draw(TWO, '2026-03', '2026-02-12')
    expect(key()).toEqual(['March, entered ahead 2,50 €', 'February 10,00 €'])
    expect(choice()).toBeNull()
  })

  it('reads the month and the average at the day pressed, to the last day of the longest month', () => {
    draw(TWO, '2026-03', '2026-03-12')
    const chart = screen.getByRole('img', { name: /^Spending by day in March/ })
    const read = () => [...document.querySelectorAll('[role="tooltip"]')].map((t) => t.textContent).join()
    fireEvent.keyDown(chart, { key: 'Home' })
    expect(read()).toContain('By 1 Mar 2026')
    expect(read()).toContain('2-month average0,00 €')
    for (let day = 2; day <= 10; day++) fireEvent.keyDown(chart, { key: 'ArrowRight' })
    expect(read()).toContain('By 10 Mar 2026')
    expect(read()).toContain('2-month average8,00 €')
    fireEvent.keyDown(chart, { key: 'End' })
    expect(read()).toContain('By 31 Mar 2026')
    expect(read()).toContain('not yet')
    expect(read()).toContain('2-month average25,00 €')
  })

  it('says the average is whole on a day none of its months has', () => {
    // February and April of a leap year against a May of 31 days.
    const rows = [BEGUN, spent(1, '2024-02-29', 1_000), spent(2, '2024-04-30', 3_000), spent(3, '2024-05-31', 700)]
    draw(rows, '2024-05', '2024-07-01')
    expect(key()).toEqual(['May 7,00 €', '2-month average 20,00 €'])
    const chart = screen.getByRole('img', { name: /^Spending by day in May/ })
    fireEvent.keyDown(chart, { key: 'End' })
    const read = [...document.querySelectorAll('[role="tooltip"]')].map((t) => t.textContent).join()
    expect(read).toContain('By 31 May 2024')
    expect(read).toContain('2-month average, whole month20,00 €')
  })

  it('leaves out a month with nothing spent in it, and is not an average of one month', () => {
    const rows = [
      BEGUN,
      spent(1, '2026-01-05', 1_000),
      spent(2, '2026-02-05', 90_000, { type: 'income' }),
      spent(3, '2026-03-05', 3_000),
      spent(4, '2026-04-05', 500),
    ]
    draw(rows, '2026-04', '2026-06-01')
    expect(key()).toEqual(['April 5,00 €', '2-month average 20,00 €'])
    cleanup()
    // March has January alone to go by: its line is the month before, which spent nothing, and there is no choice.
    draw(rows, '2026-03', '2026-06-01')
    expect(key()).toEqual(['March 30,00 €', 'February 0,00 €'])
    expect(choice()).toBeNull()
  })
})

/** A ledger of `count` months before July 2026, each of another amount on days that differ, and July itself. */
function monthsBefore(count: number): Transaction[] {
  const before = Array.from({ length: count }, (_, i) => {
    const month = shiftBudgetMonth('2026-07', -(i + 1))
    return [
      spent(i * 3 + 1, `${month}-0${(i % 9) + 1}`, 10_000 * (i + 1) + 37 * i),
      spent(i * 3 + 2, `${month}-28`, 4_321 + i),
      spent(i * 3 + 3, `${month}-1${i % 9}`, 1_000 + 11 * i, { type: 'refund' }),
      // A card charge still to be paid in every other month: it counts, as it does in that month's Expenses figure.
      ...(i % 2 ? [spent(500 + i, `${month}-21`, 2_222 + i, { status: 'forecast' })] : []),
    ]
  })
  return [...before.flat(), spent(900, '2026-07-03', 5_000)]
}

const totalOf = (
  rows: Transaction[],
  month: string,
) => computeMonthlyTotals(rows, { includeForecast: true }).get(month)!.expensesCents
const euros = (cents: number) => formatCents(cents, resolveMoneyFormat('EUR', 'es-ES'))

describe('how many months the average is of', () => {
  it('has no dashed line and no choice with no month before', () => {
    draw(monthsBefore(0), '2026-07', '2026-09-01')
    expect(key()).toEqual(['July 50,00 €'])
    expect(choice()).toBeNull()
  })

  it.each([1, 2])('is the month before, with no choice, with %i before: the first of them is in no average', (held) => {
    const rows = monthsBefore(held)
    draw(rows, '2026-07', '2026-09-01')
    expect(key()).toEqual(['July 50,00 €', `June ${euros(totalOf(rows, '2026-06'))}`])
    expect(choice()).toBeNull()
  })

  it.each([
    [3, 2],
    [4, 3],
    [6, 5],
    [7, 6],
    [13, 6],
  ])('with %i months before is the mean of the newest %i, to the cent', (held, counted) => {
    const rows = monthsBefore(held)
    const newest = Array.from({ length: counted }, (_, i) => totalOf(rows, shiftBudgetMonth('2026-07', -(i + 1))))
    draw(rows, '2026-07', '2026-09-01')
    expect(key()).toEqual(['July 50,00 €', `${counted}-month average ${euros(averageMonthlyCents(newest))}`])
    expect(choice()).not.toBeNull()
  })

  const FORMATS = [
    ['EUR', 'es-ES'],
    ['USD', 'en-US'],
    ['JPY', 'en-US'],
  ] as const
  const CASES = FORMATS.flatMap(([currency, locale]) =>
    [1, 13, 28].flatMap((rolloverDay) =>
      ['2026-07-01', '2026-07-12', '2026-09-30'].flatMap((today) =>
        ['2026-02', '2026-06', '2026-07', '2026-08'].map((month) => ({ currency, locale, rolloverDay, today, month })),
      ),
    ),
  )
  it.each(CASES)(
    'ends on the mean of the Expenses figures: $currency $locale, months from day $rolloverDay, $month seen on $today',
    ({ currency, locale, rolloverDay, today, month }) => {
      const rows = monthsBefore(13).map((r) => ({ ...r, budgetMonth: defaultBudgetMonth(r.date, rolloverDay) }))
      const totals = computeMonthlyTotals(rows, { includeForecast: true })
      const open = defaultBudgetMonth(today, rolloverDay)
      // The six months before the one shown, or before the one under way for a month that has not begun.
      const from = month < open ? month : open
      const six = Array.from({ length: 6 }, (_, i) => totals.get(shiftBudgetMonth(from, -(i + 1)))?.expensesCents ?? 0)
      const spentIn = six.filter((cents) => cents !== 0)
      const format = resolveMoneyFormat(currency, locale)
      draw(rows, month, today, { currency, locale, rolloverDay })
      expect(spentIn.length).toBeGreaterThanOrEqual(2)
      expect(key()[1]).toMatch(new RegExp(`^${spentIn.length}-month average`))
      if (month !== open)
        expect(key()[1]).toBe(`${spentIn.length}-month average ${formatCents(averageMonthlyCents(spentIn), format)}`)
      // The month's own line and the figure over it are what they are with the month before chosen.
      const own = [key()[0], ...figures()]
      choose('Last month')
      expect([key()[0], ...figures()]).toEqual(own)
    },
  )
})

describe('a ledger begun part-way through its first month', () => {
  const tooltip = () => [...document.querySelectorAll('[role="tooltip"]')].map((t) => t.textContent).join()
  /** Everything the opening says of the dashed line: the line, the key, the card on the first, the same and the last day. */
  const readings = (month: string) => {
    const chart = screen.getByRole('img', { name: new RegExp(`^Spending by day in ${month}`) })
    const card = (day: string) => {
      fireEvent.keyDown(chart, { key: day })
      return tooltip()
    }
    return {
      name: chart.getAttribute('aria-label'),
      key: key(),
      line: [...chart.querySelectorAll('path[stroke-dasharray]')].map((path) => path.getAttribute('d')),
      cards: ['Home', 'ArrowRight', 'End'].map(card),
      offered: choice() !== null,
    }
  }

  it('is not told that its part of a month is what a month costs', () => {
    // 300,00 from 25 October, 1.500,00 over November, and 1.000,00 by 20 December.
    const november = Array.from({ length: 30 }, (_, i) =>
      spent(10 + i, `2026-11-${String(i + 1).padStart(2, '0')}`, 5_000),
    )
    draw([spent(1, '2026-10-25', 30_000), ...november, spent(2, '2026-12-20', 100_000)], '2026-12', '2026-12-20')
    const { name, key: said, cards, offered } = readings('December')
    expect(said).toEqual(['December so far 1000,00 €', 'November by the same day 1000,00 €'])
    expect(name).toBe('Spending by day in December, against November')
    expect(cards[0]).toContain('November50,00 €')
    expect(cards[2]).toContain('November, whole month1500,00 €')
    expect(offered).toBe(false)
  })

  const STARTS = [1, 2, 15, 25, 31]
  const CASES = STARTS.flatMap((day) => [1, 2, 3, 6, 7, 13].map((held) => ({ day, held })))
  it.each(CASES)('begun on day $day, $held months before the one in view', ({ day, held }) => {
    // The ledger of `held` months before July whose first has nothing before the day it began on.
    const all = monthsBefore(held)
    const first = shiftBudgetMonth('2026-07', -held)
    const last = day === 31 ? budgetMonthLength(first) : day
    const later = all.filter((t) => t.budgetMonth !== first)
    const begun = (cents: number) => [spent(700, `${first}-${String(last).padStart(2, '0')}`, cents), ...later]
    for (const today of ['2026-07-12', '2026-09-01']) {
      const [little, much] = [123, 987_654].map((cents) => {
        cleanup()
        draw(begun(cents), '2026-07', today)
        return readings('July')
      })
      const others = Math.min(held - 1, 6)
      if (others >= 2) {
        const cents = Array.from({ length: others }, (_, i) => totalOf(later, shiftBudgetMonth('2026-07', -(i + 1))))
        const label = `${others}-month average`
        // Whatever the first month has in it, nothing the screen says of the average moves.
        expect(much).toEqual(little)
        expect(little!.name).toBe(`Spending by day in July, against the ${label}`)
        expect(little!.cards[2]).toContain(`${label}${euros(averageMonthlyCents(cents))}`)
        expect(little!.key[1]).toMatch(new RegExp(`^${label} `))
        if (today > '2026-08') expect(little!.key[1]).toBe(`${label} ${euros(averageMonthlyCents(cents))}`)
        expect(little!.line).toHaveLength(1)
        expect(little!.offered).toBe(true)
      } else {
        // The month before, named as such, even where it is the first: the switch is not there to say otherwise.
        const cents = held === 1 ? 123 : totalOf(later, '2026-06')
        expect(little!.name).toBe('Spending by day in July, against June')
        expect(little!.cards[2]).toContain(`June, whole month${euros(cents)}`)
        if (today > '2026-08') expect(little!.key[1]).toBe(`June ${euros(cents)}`)
        expect(little!.line).toHaveLength(1)
        expect(little!.offered).toBe(false)
      }
    }
  })
})

describe('the choice between a typical month and the month before', () => {
  it('draws one or the other, and changes no figure of the month', () => {
    draw(TWO, '2026-03', '2026-03-12')
    const before = figures()
    choose('Last month')
    expect(chosen()).toBe('Last month')
    expect(key()).toEqual(['March so far 2,50 €', 'February by the same day 6,00 €'])
    expect(screen.getByRole('img', { name: 'Spending by day in March, against February' })).toBeVisible()
    expect(document.querySelectorAll('path[stroke-dasharray]')).toHaveLength(1)
    choose('Average')
    expect(key()[1]).toBe('2-month average by the same day 8,00 €')
    expect(document.querySelectorAll('path[stroke-dasharray]')).toHaveLength(1)
    expect(figures()).toEqual(before)
  })

  it('is kept on the device, for the month before and back', () => {
    draw(TWO, '2026-03', '2026-03-12')
    choose('Last month')
    expect(localStorage.getItem(OWNER_KEYS.monthChartAgainst)).toBe('last')
    cleanup()
    draw(TWO, '2026-03', '2026-03-12')
    expect(chosen()).toBe('Last month')
    expect(key()[1]).toBe('February by the same day 6,00 €')
    choose('Average')
    cleanup()
    draw(TWO, '2026-03', '2026-03-12')
    expect(chosen()).toBe('Average')
  })

  it('is kept for the person signed in, and not for the next one on the same device', () => {
    const as = (owner: string) => {
      cleanup()
      draw(TWO, '2026-03', '2026-03-12', {}, (page) => (
        <AccountOwnerContext.Provider value={owner}>{page}</AccountOwnerContext.Provider>
      ))
    }
    as('u1041')
    choose('Last month')
    expect(localStorage.getItem(ownerKey(OWNER_KEYS.monthChartAgainst, 'u1041'))).toBe('last')
    expect(localStorage.getItem(OWNER_KEYS.monthChartAgainst)).toBeNull()
    as('u1042')
    expect(chosen()).toBe('Average')
    as('u1041')
    expect(chosen()).toBe('Last month')
  })

  it('is a typical month for anything else found saved, and holds where nothing can be saved', () => {
    localStorage.setItem(OWNER_KEYS.monthChartAgainst, 'both')
    draw(TWO, '2026-03', '2026-03-12')
    expect(chosen()).toBe('Average')
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full')
    })
    choose('Last month')
    expect(key()[1]).toBe('February by the same day 6,00 €')
    cleanup()
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('refused')
    })
    draw(TWO, '2026-03', '2026-03-12')
    expect(chosen()).toBe('Average')
  })

  it('has nothing dashed for the month before where that month has nothing entered', () => {
    const rows = [BEGUN, spent(1, '2026-01-05', 1_000), spent(2, '2026-02-05', 3_000), spent(3, '2026-04-05', 500)]
    draw(rows, '2026-04', '2026-06-01')
    expect(key()).toEqual(['April 5,00 €', '2-month average 20,00 €'])
    choose('Last month')
    expect(key()).toEqual(['April 5,00 €'])
    expect(chosen()).toBe('Last month')
  })

  it('is not on a wide screen, which has no chart', () => {
    media.setMatching(() => false)
    draw(TWO, '2026-03', '2026-03-12')
    expect(choice()).toBeNull()
  })
})
