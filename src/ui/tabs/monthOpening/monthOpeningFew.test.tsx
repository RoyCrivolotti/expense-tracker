/**
 * The Dashboard's opening over a ledger with next to nothing in it: no row at all, the month under way alone, and one
 * month before it, which is the ledger's first and so in no average. Each is seen both ways the app can hold a ledger:
 * every row, and a session of the months read.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ledgerOfHeld } from '#src/data/ledgerHold.ts'
import { LedgerSession } from '#src/data/ledgerSession.ts'
import { HYDRATED_DATA_MONTHS } from '#src/domain/ledger/index.ts'
import type { ExpenseDataset } from '#src/types.ts'
import { makeDataset } from '#src/testing/factories.ts'
import { installFakeMatchMedia } from '#src/testing/fakeMatchMedia.ts'
import { memorySource } from '#src/testing/ledgerSource.ts'
import { chartKey, spent } from '#src/testing/monthOpeningKit.tsx'
import { buildExpenseModel } from '#src/ui/buildExpenseModel.ts'
import { buildLedgerModel } from '#src/ui/buildLedgerModel.ts'
import { DashboardTab } from '../DashboardTab'
import { DASHBOARD_OPENING_MQ } from '../useDashboardColumns'
import { monthChart } from './monthChartChunk'

beforeAll(async () => {
  installFakeMatchMedia().setMatching((query) => query === DASHBOARD_OPENING_MQ)
  await monthChart.ready()
})
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-03-20T12:00:00'))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const HELD = {
  'every row': (dataset: ExpenseDataset) => Promise.resolve(buildExpenseModel(dataset)),
  'a session': async (dataset: ExpenseDataset) => {
    const session = new LedgerSession(memorySource(dataset), { policy: { dataMonths: HYDRATED_DATA_MONTHS } })
    await session.open()
    return buildLedgerModel(ledgerOfHeld(session.getState().held!))
  },
}

const NOW = spent(2, '2026-03-05', 2_500)
const LEDGERS = [
  {
    name: 'no row at all',
    rows: [],
    figure: '0,00 €',
    before: null,
  },
  { name: 'the month under way alone', rows: [NOW], figure: '25,00 €', before: null },
  {
    name: "the ledger's first month before it",
    rows: [spent(1, '2026-02-10', 4_000), NOW],
    figure: '25,00 €',
    before: 'February',
  },
]
const CASES = Object.entries(HELD).flatMap(([held, modelOf]) => LEDGERS.map((ledger) => ({ held, modelOf, ...ledger })))

/** An amount that is none: infinity, not a number, nothing, or a minus sign on zero. */
const NO_AMOUNT = /∞|Infinity|NaN|undefined|[-−]\s*[€$]?\s*0+([.,]0+)?(?![\d.,])/

/** Everything on the page that is read, on the screen or aloud, and every number the chart is drawn from. */
function everythingSaid(): string[] {
  const attributes = [...document.body.querySelectorAll('*')].flatMap((el) =>
    ['aria-label', 'aria-valuetext', 'title', 'd', 'points', 'cx', 'cy', 'x1', 'x2', 'y1', 'y2'].flatMap(
      (name) => el.getAttribute(name) ?? [],
    ),
  )
  const words = [...document.body.querySelectorAll('*')].map((el) => el.textContent)
  return [...words, ...attributes.filter((a) => /[A-Za-z]{2}|∞/.test(a))]
}

describe('the opening of a ledger with next to nothing in it', () => {
  it.each(CASES)('$held, $name', async ({ modelOf, rows, figure, before }) => {
    const model = await modelOf(makeDataset({ transactions: rows }))
    // The month the app is on when none was picked: the newest, or none.
    render(<DashboardTab model={model} month={model.months.at(-1) ?? ''} />)
    const own = `March so far ${figure}`
    expect(chartKey()).toEqual(before ? [own, `${before} by the same day 40,00 €`] : [own])
    const chart = screen.getByRole('img', { name: /^Spending by day/ })
    expect(chart).toHaveAccessibleName(`Spending by day in March${before ? `, against ${before}` : ''}`)
    expect(chart.querySelectorAll('path[stroke-dasharray]')).toHaveLength(before ? 1 : 0)
    expect(screen.queryByRole('radiogroup', { name: 'Compare the month with' })).toBeNull()
    expect(everythingSaid().filter((said) => NO_AMOUNT.test(said))).toEqual([])
    for (const day of ['Home', 'ArrowRight', 'End']) {
      fireEvent.keyDown(chart, { key: day })
      const card = document.querySelector('[role="tooltip"]')!
      expect(card).toHaveTextContent('March')
      expect(everythingSaid().filter((said) => NO_AMOUNT.test(said))).toEqual([])
    }
  })

  it.each(Object.entries(HELD))(
    '%s: with no row, is of the month the rollover day puts today in',
    async (_, modelOf) => {
      const dataset = makeDataset({ transactions: [] })
      dataset.settings = { ...dataset.settings, budgetRolloverDay: 13 }
      // 20 March is in the budget month that began on the 13th.
      render(<DashboardTab model={await modelOf(dataset)} month="" />)
      expect(chartKey()).toEqual(['April so far 0,00 €'])
      // Zero is the plot's floor, which goes without its amount; a gridline over it could only name a cent.
      expect(screen.getByRole('img', { name: /^Spending by day/ })).not.toHaveTextContent('€')
    },
  )
})
