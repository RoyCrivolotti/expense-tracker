import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  computeMonthlyTotals,
  defaultBudgetMonth,
  formatCents,
  resolveMoneyFormat,
  shiftBudgetMonth,
} from '#src/engine/index.ts'
import { makeDataset, makeTransaction } from '#src/testing/factories.ts'
import { installFakeMatchMedia } from '#src/testing/fakeMatchMedia.ts'
import type { Transaction } from '#src/types.ts'
import { buildExpenseModel } from '#src/ui/buildExpenseModel.ts'
import { MoneyFormatProvider } from '#src/ui/hooks/MoneyFormatProvider.tsx'
import { DashboardTab } from '../DashboardTab'
import { DASHBOARD_OPENING_MQ } from '../useDashboardColumns'
import { monthChart } from './monthChartChunk'

const FORMATS = [
  ['EUR', 'es-ES'],
  ['EUR', 'en-GB'],
  ['USD', 'en-US'],
  ['JPY', 'en-US'],
] as const

let media: ReturnType<typeof installFakeMatchMedia>
beforeAll(async () => {
  media = installFakeMatchMedia()
  await monthChart.ready()
})
beforeEach(() => {
  media.setMatching((query) => query === DASHBOARD_OPENING_MQ)
  vi.useFakeTimers({ toFake: ['Date'] })
})
afterEach(() => vi.useRealTimers())

function draw(
  transactions: Transaction[],
  month: string,
  today: string,
  { currency = 'EUR', locale = 'es-ES', rolloverDay = 1 } = {},
) {
  vi.setSystemTime(new Date(`${today}T12:00:00`))
  const dataset = makeDataset({ transactions })
  dataset.settings = { ...dataset.settings, budgetRolloverDay: rolloverDay }
  return render(
    <MoneyFormatProvider currencyCode={currency} numberLocale={locale}>
      <DashboardTab model={buildExpenseModel(dataset)} month={month} />
    </MoneyFormatProvider>,
  )
}

const key = () =>
  screen.queryAllByRole('listitem').flatMap((li) => (li.querySelector('strong') ? [li.textContent.trim()] : []))
const spent = (
  id: number,
  date: string,
  amountCents: number,
  over: Partial<Transaction> = {},
) => makeTransaction({ id, date, budgetMonth: date.slice(0, 7), amountCents, ...over })

const ROWS = [
  spent(1, '2026-01-10', 30_000),
  spent(2, '2026-01-31', 12_345),
  spent(3, '2026-02-03', 10_000),
  spent(4, '2026-02-10', 2_050, { type: 'refund' }),
  spent(5, '2026-02-27', 700),
]

describe('the month the Dashboard opens on, on a phone', () => {
  it('names the month so far and the one before it at the same day', () => {
    draw(ROWS, '2026-02', '2026-02-12')
    expect(key()).toEqual(['February so far 86,50 €', 'January by the same day 300,00 €'])
    // The charge of the 27th counts already, as it does in the figure.
    expect(screen.getByText('7,00 € of it is dated later this month.')).toBeInTheDocument()
  })

  it('names both months whole once it is over', () => {
    draw(ROWS, '2026-02', '2026-04-01')
    expect(key()).toEqual(['February 86,50 €', 'January 423,45 €'])
    expect(screen.queryByText(/dated later/)).toBeNull()
  })

  it('says what is entered ahead in a month that has not begun', () => {
    draw(ROWS, '2026-02', '2026-01-20')
    expect(key()).toEqual(['February, entered ahead 86,50 €', 'January 423,45 €'])
  })

  it('counts a card charge still to be paid, and no investment or cancelled row, as the figure does', () => {
    const rows = [
      spent(1, '2026-02-03', 10_000),
      spent(2, '2026-02-04', 2_500, { status: 'forecast' }),
      spent(3, '2026-02-05', 50_000, { type: 'investment' }),
      spent(4, '2026-02-06', 7_000, { status: 'cancelled' }),
    ]
    draw(rows, '2026-02', '2026-04-01')
    expect(screen.getByText('Expenses').nextElementSibling).toHaveTextContent('−125,00 €')
    expect(key()).toEqual(['February 125,00 €'])
  })

  it('draws one line in the first month there is', () => {
    draw(ROWS, '2026-01', '2026-02-12')
    expect(key()).toEqual(['January 423,45 €'])
    expect(screen.getByRole('img', { name: 'Spending by day in January' })).toBeInTheDocument()
  })

  it('keeps a line that refunds take below nothing inside the chart', () => {
    draw([spent(1, '2026-02-02', 90_000, { type: 'refund' }), spent(2, '2026-02-05', 20_000)], '2026-02', '2026-03-20')
    expect(key()).toEqual(['February -700,00 €'])
    const chart = screen.getByRole('img', { name: 'Spending by day in February' })
    const height = Number(chart.getAttribute('viewBox')!.split(' ')[3])
    const line = [...chart.querySelectorAll('path')].map((path) => path.getAttribute('d')!).join(' ')
    const ys = [...line.matchAll(/[ML ]-?[\d.]+[, ](-?[\d.]+)/g)].map((m) => Number(m[1]))
    expect(ys.length).toBeGreaterThanOrEqual(28)
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(0)
    expect(Math.max(...ys)).toBeLessThanOrEqual(height)
  })

  it('draws an empty ledger without a figure that is not a number', () => {
    const { container } = draw([], '2026-02', '2026-02-01')
    expect(key()).toEqual(['February so far 0,00 €'])
    expect(container.innerHTML).not.toMatch(/NaN|Infinity/)
  })

  const CASES = FORMATS.flatMap(([currency, locale]) =>
    [1, 13, 28].flatMap((rolloverDay) =>
      ['2026-02-01', '2026-02-12', '2026-02-28', '2026-03-31'].flatMap((today) =>
        ['2026-01', '2026-02', '2026-03'].map((month) => ({ currency, locale, rolloverDay, today, month })),
      ),
    ),
  )
  it.each(CASES)(
    'ends on the Expenses figure: $currency $locale, months from day $rolloverDay, $month seen on $today',
    ({ currency, locale, rolloverDay, today, month }) => {
      const rows = ROWS.map((r) => ({ ...r, budgetMonth: defaultBudgetMonth(r.date, rolloverDay) }))
      const totals = computeMonthlyTotals(rows, { includeForecast: true })
      const format = resolveMoneyFormat(currency, locale)
      const cents = totals.get(month)?.expensesCents ?? 0
      const before = totals.get(shiftBudgetMonth(month, -1))
      const open = defaultBudgetMonth(today, rolloverDay) === month
      draw(rows, month, today, { currency, locale, rolloverDay })
      expect(key()[0]).toContain(formatCents(cents, format))
      expect(screen.getByText('Expenses').nextElementSibling).toHaveTextContent(
        formatCents(Math.abs(cents), format).replace(/\s/g, ' '),
      )
      expect(key()).toHaveLength(before ? 2 : 1)
      if (before && !open) expect(key()[1]).toContain(formatCents(before.expensesCents, format))
    },
  )

  it('reads both months at the day pressed, and says so where the month has not got that far', () => {
    draw(ROWS, '2026-02', '2026-02-12')
    const chart = screen.getByRole('img', { name: 'Spending by day in February, against January' })
    fireEvent.keyDown(chart, { key: 'Home' })
    expect(screen.getByText('By 1 Feb 2026')).toBeInTheDocument()
    fireEvent.keyDown(chart, { key: 'End' })
    expect(screen.getByText('By day 31')).toBeInTheDocument()
    expect(screen.getByText('not yet')).toBeInTheDocument()
  })

  it('keeps the other three figures under the chart', () => {
    draw([spent(9, '2026-02-02', 5_000, { type: 'income' })], '2026-02', '2026-02-12')
    const order = ['Expenses', 'Income', 'Net saving', 'Invested'].map((label) => screen.getByText(label))
    const chart = screen.getByRole('img', { name: /Spending by day/ })
    expect(order[0]!.compareDocumentPosition(chart)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    for (const label of order.slice(1))
      expect(chart.compareDocumentPosition(label)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('leaves a wide screen its four figures and no chart', () => {
    media.setMatching(() => false)
    draw(ROWS, '2026-02', '2026-02-12')
    expect(screen.queryByRole('img', { name: /Spending by day/ })).toBeNull()
    expect(screen.getByText('Income').parentElement!.parentElement!.children).toHaveLength(4)
  })
})
