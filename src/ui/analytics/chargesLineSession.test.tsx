import { act, render, screen, waitFor } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { sortedMonths } from '#src/domain/engine/dates.ts'
import { memorySource } from '#src/testing/ledgerSource.ts'
import { syntheticLedger } from '#src/testing/syntheticLedger.ts'
import { CHARGES_LINE } from '#src/ui/historyWords.ts'
import { useLedgerData } from '#src/ui/useLedgerData.ts'
import { OverviewView } from './overview/OverviewView'

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }),
  })
})

type Source = ReturnType<typeof memorySource>

/** Reads of the series that answer only when told to: the first fails, the others read as usual. */
function heldSeries(source: Source) {
  const read = source.readSeriesPart.bind(source)
  const waiting: Array<() => void> = []
  let asked = 0
  source.readSeriesPart = () =>
    new Promise((resolve, reject) => {
      const first = asked++ === 0
      waiting.push(() => (first ? reject(new Error('down')) : void read().then(resolve, reject)))
    })
  return { answer: () => act(() => waiting.shift()!()), pending: () => waiting.length }
}

function overviewOf(
  source: Source,
  month: string,
) {
  const handle: { reload?: () => void } = {}
  function Screen() {
    const data = useLedgerData(source)
    handle.reload = data.reload
    if (!data.model) return null
    return (
      <OverviewView
        model={data.model}
        month={month}
        basis="committed"
        period="month"
        compare="prevMonth"
        today={`${month}-20`}
        openMonth={month}
        onSelectMonth={vi.fn()}
        onShowView={vi.fn()}
      />
    )
  }
  // The source is made once, outside the screen: a source made on every render would open a session on every render.
  const view = render(<Screen />)
  return { view, handle }
}

const anyLine = () => Object.values(CHARGES_LINE).flatMap((line) => screen.queryAllByText(line))

describe.each([13, 20])('the line on the cards over a ledger of %i months', (count) => {
  const dataset = syntheticLedger({ months: count, perMonth: 20, seed: count })
  const month = sortedMonths(dataset.transactions.map((t) => t.budgetMonth)).at(-1)!

  /** What the Overview shows once a first read of the series has landed. */
  async function loaded(): Promise<string> {
    const source = memorySource(dataset)
    const { view } = overviewOf(source, month)
    await screen.findByText('Flexible spending pace')
    await waitFor(() => expect(source.calls).toContain('series'))
    await waitFor(() => expect(screen.queryByText(/recurring charges/)).toBeNull())
    const text = view.container.textContent
    view.unmount()
    return text
  }

  it('says fetching, then failed, then nothing once a later read lands, and then shows what a first good read does', async () => {
    const expected = await loaded()
    expect(expected).not.toMatch(/recurring charges/)
    const source = memorySource(dataset)
    const series = heldSeries(source)
    const { view, handle } = overviewOf(source, month)
    await screen.findByText('Flexible spending pace')
    await waitFor(() => expect(series.pending()).toBe(1))
    expect(screen.getAllByText(CHARGES_LINE.fetching).length).toBeGreaterThan(0)

    series.answer()
    await waitFor(() => expect(screen.getAllByText(CHARGES_LINE.failed).length).toBeGreaterThan(0))
    expect(screen.queryAllByText(CHARGES_LINE.fetching)).toEqual([])

    act(() => handle.reload!())
    await waitFor(() => expect(series.pending()).toBe(1))
    series.answer()
    await waitFor(() => expect(anyLine()).toEqual([]))
    await waitFor(() => expect(view.container.textContent).toBe(expected))
  })
})
