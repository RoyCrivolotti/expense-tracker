/**
 * The Dashboard's chart over a real ledger session, on the oldest month of the newest window: the month before it is
 * not held, only its pinned rows (instalments, investments, flagged ones) and its sums, which are less than it cost.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ledgerOfHeld } from '#src/data/ledgerHold.ts'
import { LedgerSession } from '#src/data/ledgerSession.ts'
import { HYDRATED_DATA_MONTHS } from '#src/domain/ledger/index.ts'
import {
  EU_MONEY_FORMAT,
  averageMonthlyCents,
  computeMonthlyTotals,
  formatCents,
  priorBudgetMonth,
  shiftBudgetMonth,
  sortedMonths,
} from '#src/engine/index.ts'
import { adversarialLedger } from '#src/testing/adversarialLedger.ts'
import { installFakeMatchMedia } from '#src/testing/fakeMatchMedia.ts'
import { memorySource } from '#src/testing/ledgerSource.ts'
import { buildLedgerModel } from '#src/ui/buildLedgerModel.ts'
import { OWNER_KEYS } from '#src/ui/hooks/accountOwner.ts'
import { DashboardTab } from '../DashboardTab'
import { DASHBOARD_OPENING_MQ } from '../useDashboardColumns'
import { monthChart } from './monthChartChunk'
import { monthName } from './monthReading'

const dataset = adversarialLedger()
const months = sortedMonths(dataset.transactions.map((t) => t.budgetMonth))
const newest = months.at(-1)!
const totals = computeMonthlyTotals(dataset.transactions, { includeForecast: true })
const month = months.at(-HYDRATED_DATA_MONTHS)!
const before = priorBudgetMonth(month)
const euros = (m: string) => formatCents(totals.get(m)?.expensesCents ?? 0, EU_MONEY_FORMAT)

beforeAll(async () => {
  installFakeMatchMedia().setMatching((query) => query === DASHBOARD_OPENING_MQ)
  await monthChart.ready()
})
afterEach(() => {
  cleanup()
  localStorage.clear()
})

async function opened() {
  const source = memorySource(dataset)
  const session = new LedgerSession(source, { policy: { dataMonths: HYDRATED_DATA_MONTHS } })
  await session.open()
  return { source, session }
}

/** What the Dashboard says of `shown` from what the session holds now: the key's figures and the lines drawn. */
function dashboard(
  session: LedgerSession,
  shown = month,
) {
  cleanup()
  render(<DashboardTab model={buildLedgerModel(ledgerOfHeld(session.getState().held!))} month={shown} />)
  const chart = screen.queryByRole('img', { name: /^Spending by day/ })
  const key = [...document.querySelectorAll('li')].flatMap((li) =>
    li.querySelector('strong') && li.closest('[class*="key"]') ? [li.textContent.trim()] : [],
  )
  if (chart) fireEvent.keyDown(chart, { key: 'End' })
  const read = [...document.querySelectorAll('[role="tooltip"]')].map((t) => t.textContent).join()
  return { chart: chart?.getAttribute('aria-label') ?? null, key, read }
}

const ALONE = { chart: `Spending by day in ${monthName(month)}`, key: [`${monthName(month)} ${euros(month)}`] }

function expectAlone(session: LedgerSession) {
  const { chart, key, read } = dashboard(session)
  expect({ chart, key }).toEqual(ALONE)
  expect(read).toContain(euros(month))
  expect(read).not.toContain(monthName(before))
}

describe('the month before one at the end of what is held', () => {
  beforeEach(() => localStorage.setItem(OWNER_KEYS.monthChartAgainst, 'last'))

  it('is a case with something to get wrong: some of its rows are here, and not all', async () => {
    const { session } = await opened()
    const { held } = session.getState()
    expect(held!.rows.has(month)).toBe(true)
    expect(held!.rows.has(before)).toBe(false)
    const pinned = held!.pinned.filter((t) => t.budgetMonth === before)
    const partial = computeMonthlyTotals(pinned, { includeForecast: true }).get(before)
    expect(partial).toBeDefined()
    expect(partial!.expensesCents).not.toBe(totals.get(before)!.expensesCents)
  })

  it('has no line and no figure while its rows are being read, and both when they arrive', async () => {
    const { source, session } = await opened()
    let answer = () => {}
    const wait = new Promise<void>((resolve) => (answer = resolve))
    const read = source.readMonthsPart.bind(source)
    source.readMonthsPart = async (range) => {
      await wait
      return read(range)
    }
    const viewed = session.view(month)
    expect(session.getState().hydrating).toBe(true)
    expectAlone(session)
    answer()
    await viewed
    const { chart, key } = dashboard(session)
    expect(chart).toBe(`Spending by day in ${monthName(month)}, against ${monthName(before)}`)
    expect(key).toEqual([`${monthName(month)} ${euros(month)}`, `${monthName(before)} ${euros(before)}`])
  })

  it('has neither when the read fails', async () => {
    const { source, session } = await opened()
    source.readMonthsPart = () => Promise.reject(new Error('no answer'))
    await session.view(month)
    expect(session.getState().error).toBe('no answer')
    expectAlone(session)
  })

  it('has neither on a copy opened offline, and every month says only what it has whole', async () => {
    const { source, session: online } = await opened()
    const session = new LedgerSession(source, { policy: { dataMonths: HYDRATED_DATA_MONTHS } })
    session.restore(online.getState().held!, newest)
    expect(session.getState().offline).toBe(true)
    await session.view(month)
    expectAlone(session)
    const { held } = session.getState()
    for (const shown of months) {
      const prior = priorBudgetMonth(shown)
      const { chart, key } = dashboard(session, shown)
      const own = [`${monthName(shown)} ${euros(shown)}`]
      const both = [...own, `${monthName(prior)} ${euros(prior)}`]
      expect(chart !== null, shown).toBe(held!.rows.has(shown))
      expect(key, shown).toEqual(!held!.rows.has(shown) ? [] : held!.rows.has(prior) ? both : own)
    }
  })

  it('draws no days for a month in view that is not held itself, and still shows its figure', async () => {
    const { session } = await opened()
    expect(dashboard(session, before)).toEqual({ chart: null, key: [], read: '' })
    expect(screen.getByText('The days of this month are not on this device yet.')).toBeInTheDocument()
    expect(screen.getByText('Expenses').nextElementSibling).toHaveTextContent(euros(before).replace(/\s/g, ' '))
  })
})

/** What the months of a typical month of `shown` came to when those in `whole` are held: of the six before it, never the
 * ledger's first, and only the ones that spent. */
function typicalOf(
  shown: string,
  whole: (month: string) => boolean,
) {
  const six = Array.from({ length: 6 }, (_, i) => shiftBudgetMonth(shown, -(i + 1)))
  const cents = six.filter((m) => m > months[0]! && whole(m)).map((m) => totals.get(m)?.expensesCents ?? 0)
  return cents.filter((c) => c !== 0)
}
const average = (cents: number[]) =>
  `${cents.length}-month average ${formatCents(averageMonthlyCents(cents), EU_MONEY_FORMAT)}`

describe('a typical month at the end of what is held', () => {
  it('is a case with something to get wrong: months before it have rows here that are not all of theirs', async () => {
    const { session } = await opened()
    const { held } = session.getState()
    const six = Array.from({ length: 6 }, (_, i) => shiftBudgetMonth(month, -(i + 1)))
    expect(six.some((m) => held!.rows.has(m))).toBe(false)
    const partial = computeMonthlyTotals(held!.pinned, { includeForecast: true })
    const wrong = six.map((m) => partial.get(m)?.expensesCents ?? 0).filter((c) => c !== 0)
    // Two of them at least, so their rows alone would pass for an average of months.
    expect(wrong.length).toBeGreaterThanOrEqual(2)
    expect(averageMonthlyCents(wrong)).not.toBe(averageMonthlyCents(typicalOf(month, () => true)))
  })

  it('is not drawn from months that are being read, and is once they arrive', async () => {
    const { source, session } = await opened()
    let answer = () => {}
    const wait = new Promise<void>((resolve) => (answer = resolve))
    const read = source.readMonthsPart.bind(source)
    source.readMonthsPart = async (range) => {
      await wait
      return read(range)
    }
    const viewed = session.view(month)
    expectAlone(session)
    expect(screen.queryByRole('radiogroup', { name: 'Compare the month with' })).toBeNull()
    answer()
    await viewed
    const six = typicalOf(month, () => true)
    expect(six).toHaveLength(6)
    const { chart, key, read: card } = dashboard(session)
    expect(chart).toBe(`Spending by day in ${monthName(month)}, against the 6-month average`)
    expect(key).toEqual([`${monthName(month)} ${euros(month)}`, average(six)])
    expect(card).toContain(`6-month average${formatCents(averageMonthlyCents(six), EU_MONEY_FORMAT)}`)
    expect(screen.getByRole('radiogroup', { name: 'Compare the month with' })).toBeInTheDocument()
  })

  it('is not drawn when the read fails', async () => {
    const { source, session } = await opened()
    source.readMonthsPart = () => Promise.reject(new Error('no answer'))
    await session.view(month)
    expectAlone(session)
  })

  it('is made, for every month of a copy opened offline, of the months held whole and of no other', async () => {
    const { source, session: online } = await opened()
    const session = new LedgerSession(source, { policy: { dataMonths: HYDRATED_DATA_MONTHS } })
    session.restore(online.getState().held!, newest)
    await session.view(month)
    const { held } = session.getState()
    const whole = (m: string) => held!.rows.has(m) || !months.includes(m)
    const counts = new Set<number>()
    for (const shown of months) {
      const prior = priorBudgetMonth(shown)
      const { key } = dashboard(session, shown)
      if (!held!.rows.has(shown)) {
        expect(key, shown).toEqual([])
        continue
      }
      const cents = typicalOf(shown, whole)
      counts.add(cents.length)
      const own = `${monthName(shown)} ${euros(shown)}`
      const against =
        cents.length >= 2 ? [average(cents)] : held!.rows.has(prior) ? [`${monthName(prior)} ${euros(prior)}`] : []
      expect(key, shown).toEqual([own, ...against])
    }
    // From none to six: the window's oldest months have fewer months held before them.
    expect([...counts].sort()).toEqual([0, 1, 2, 3, 4, 5, 6])
  })
})
