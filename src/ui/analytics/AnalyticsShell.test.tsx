import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { buildExpenseModel } from '../buildExpenseModel'
import { makeDataset, makeTransaction } from '#src/testing/factories.ts'
import type { Transaction } from '#src/types.ts'
import { resizeObservers } from '#src/test/setup.ts'
import { AnalyticsShell } from './AnalyticsShell'

// The charts read matchMedia, which jsdom does not implement.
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

/** A payment in each of the 24 months before the one on screen, so that every comparison has something to compare with. */
const TWO_YEARS = Array.from({ length: 24 }, (_, i) => {
  const budgetMonth = `${2024 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`
  return makeTransaction({ id: 100 + i, budgetMonth, date: `${budgetMonth}-02`, type: 'expense', amountCents: 80_000 })
})

function renderShell(earlier: Transaction[] = []) {
  const model = buildExpenseModel(
    makeDataset({
      transactions: [
        makeTransaction({ id: 1, budgetMonth: '2026-01', type: 'income', amountCents: 300_000 }),
        ...earlier,
        makeTransaction({ id: 2, budgetMonth: '2026-01', type: 'expense', amountCents: 100_000 }),
        makeTransaction({
          id: 3,
          budgetMonth: '2026-01',
          type: 'expense',
          amountCents: 50_000,
          status: 'forecast',
        }),
      ],
    }),
  )
  return render(<AnalyticsShell model={model} month="2026-01" onMonthChange={vi.fn()} />)
}

describe('AnalyticsShell', () => {
  it('offers Overview, Spending and Cash as tabs over one panel, opening on Overview', () => {
    renderShell()

    expect(screen.getByRole('tablist', { name: 'Analytics view' })).toBeInTheDocument()
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Overview', 'Spending', 'Cash'])
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tabpanel')).toHaveAccessibleName('Overview')
  })

  it('swaps the panel for the view that is tapped', () => {
    renderShell()
    const overview = screen.getByRole('tabpanel').textContent

    fireEvent.click(screen.getByRole('tab', { name: 'Cash' }))

    expect(screen.getByRole('tab', { name: 'Cash' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tabpanel')).toHaveAccessibleName('Cash')
    expect(screen.getByRole('tabpanel').textContent).not.toBe(overview)
  })

  it('defaults to the committed basis and recomputes when switched to paid only', () => {
    renderShell()
    fireEvent.click(screen.getByRole('button', { name: 'Table' }))

    // Committed: January expenses are posted 1.000 € + forecast 500 €.
    expect(screen.getAllByText('1.500,00').length).toBeGreaterThan(0)

    fireEvent.change(screen.getByRole('combobox', { name: 'Spending basis' }), { target: { value: 'paid' } })

    expect(screen.queryByText('1.500,00')).toBeNull()
    expect(screen.getAllByText('1.000,00').length).toBeGreaterThan(0)
  })

  it('offers no basis choice on Cash, which is paid-basis by nature', () => {
    renderShell()
    expect(screen.getByRole('combobox', { name: 'Spending basis' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: 'Cash' }))

    expect(screen.queryByRole('combobox', { name: 'Spending basis' })).toBeNull()
  })
})

describe('the Analytics options', () => {
  const choice = (name: string) => screen.getByRole<HTMLSelectElement>('combobox', { name })
  const offered = (name: string) => [...choice(name).options].map((o) => [o.value, o.text])

  it('offers every period, comparison and basis on Overview, opening on the month against last month, committed', () => {
    renderShell()

    expect(offered('Period')).toEqual([
      ['month', 'Month'],
      ['ytd', 'Year to date'],
      ['last12', '12 months'],
    ])
    expect(offered('Compare against')).toEqual([
      ['prevMonth', 'vs last month'],
      ['avg3', 'vs 3-mo avg'],
      ['prevYear', 'vs last year'],
    ])
    expect(offered('Spending basis')).toEqual([
      ['committed', 'Committed'],
      ['paid', 'Paid only'],
    ])
    expect([choice('Period').value, choice('Compare against').value, choice('Spending basis').value]).toEqual([
      'month',
      'prevMonth',
      'committed',
    ])
  })

  it('shows the choice in force on each chip, once, for the eye and not a second time for a screen reader', () => {
    renderShell(TWO_YEARS)
    // The chip's words are drawn for the eye only; a screen reader hears the select's own value.
    const shown = (name: string) =>
      choice(name).parentElement?.querySelector('span[aria-hidden="true"]')?.textContent ?? null
    const all = () => [shown('Period'), shown('Compare against'), shown('Spending basis')]

    expect(all()).toEqual(['Month', 'vs last month', 'Committed'])

    fireEvent.change(choice('Compare against'), { target: { value: 'avg3' } })
    fireEvent.change(choice('Spending basis'), { target: { value: 'paid' } })
    expect(all()).toEqual(['Month', 'vs 3-mo avg', 'Paid only'])
    expect([choice('Compare against').value, choice('Spending basis').value]).toEqual(['avg3', 'paid'])

    fireEvent.change(choice('Period'), { target: { value: 'last12' } })
    expect(shown('Period')).toBe('12 months')
  })

  it('names the fixed comparison of a window period as words, not as a choice that does nothing', () => {
    renderShell(TWO_YEARS)

    fireEvent.change(choice('Period'), { target: { value: 'ytd' } })
    expect(screen.queryByRole('combobox', { name: 'Compare against' })).toBeNull()
    const words = screen.getByText('vs last year')
    expect(words).not.toHaveAttribute('role')
    expect(words).not.toHaveAttribute('tabindex')
    // Plain words straight in the line of chips, not wrapped in anything that can be pressed.
    expect(words.tagName).toBe('SPAN')
    expect(words.parentElement).toBe(choice('Period').parentElement?.parentElement)

    fireEvent.change(choice('Period'), { target: { value: 'last12' } })
    expect(screen.getByText('vs the year before')).toBeInTheDocument()

    // Back on a single month, the comparison picked before is still the one in force.
    fireEvent.change(choice('Period'), { target: { value: 'month' } })
    expect(choice('Compare against').value).toBe('prevMonth')
  })

  describe('and the figures, on whether there is a comparison', () => {
    const WINDOWS = ['ytd', 'last12']
    const NO_FIGURES = ['no comparison', 'no comparison', 'no comparison', 'no comparison']
    const month = (
      budgetMonth: string,
      id: number,
      incomeCents = 300_000,
    ) => [
      makeTransaction({ id, budgetMonth, date: `${budgetMonth}-01`, type: 'income', amountCents: incomeCents }),
      makeTransaction({ id: id + 1, budgetMonth, date: `${budgetMonth}-02`, type: 'expense', amountCents: 100_000 }),
    ]

    /** The chip's words, the lead sentence and the line under each figure, for each choice of period and comparison. */
    function said(
      model: ReturnType<typeof buildExpenseModel>,
      choices: string[],
      at = '2026-02',
    ) {
      const { unmount, container } = render(<AnalyticsShell model={model} month={at} onMonthChange={vi.fn()} />)
      const seen = choices.map((picked) => {
        const window = WINDOWS.includes(picked)
        fireEvent.change(choice('Period'), { target: { value: window ? picked : 'month' } })
        if (!window) fireEvent.change(choice('Compare against'), { target: { value: picked } })
        const chips = choice('Period').closest('div')!
        return {
          chip: window
            ? chips.children[1]!.textContent
            : choice('Compare against').parentElement!.querySelector('span')!.textContent,
          sentence: container.querySelector('[class*="leadSentence"]')!.textContent,
          rows: [...container.querySelectorAll('[class*="figureChange"]:not(strong)')]
            .filter((line) => line.closest('li'))
            .map((line) => line.textContent),
        }
      })
      unmount()
      return seen
    }
    const modelOf = (transactions: ReturnType<typeof month>) => buildExpenseModel(makeDataset({ transactions }))
    const ALL = ['prevMonth', 'avg3', 'prevYear', 'ytd', 'last12']

    it('names the comparison on the chip where there is one, with figures to compare', () => {
      const thirteen = ['2025-01', '2025-02', '2026-01', '2026-02'].flatMap((m, i) => month(m, i * 2 + 1))
      const seen = said(modelOf(thirteen), ['prevMonth', 'avg3', 'prevYear', 'ytd'])
      expect(seen.map(({ chip }) => chip)).toEqual(['vs last month', 'vs 3-mo avg', 'vs last year', 'vs last year'])
      for (const { sentence, rows } of seen) {
        expect(sentence).toMatch(/^No real change from/)
        expect(rows.join()).not.toMatch(/no comparison/)
      }

      // Twelve months and the twelve before them, for the one comparison that needs both.
      const years = ['2025', '2026'].flatMap((year, y) =>
        Array.from({ length: 12 }, (_, i) =>
          month(`${year}-${String(i + 1).padStart(2, '0')}`, (y * 12 + i) * 2 + 1),
        ).flat(),
      )
      const [last12] = said(modelOf(years), ['last12'], '2026-12')
      expect(last12!.chip).toBe('vs the year before')
      expect(last12!.sentence).toMatch(/^No real change from the year before/)
    })

    it('says no comparison on both where the history does not reach, whichever comparison is chosen', () => {
      const seen = said(modelOf(month('2026-02', 1)), ALL)
      expect(seen.map(({ chip }) => chip)).toEqual(ALL.map(() => 'no comparison'))
      for (const { sentence, rows } of seen) {
        expect(sentence).toMatch(/^No comparison with/)
        expect(rows).toEqual(NO_FIGURES)
      }
    })

    it('says it for the comparison that is missing and not for the one that is there', () => {
      const seen = said(modelOf([...month('2026-01', 1), ...month('2026-02', 3)]), ALL)
      expect(seen.map(({ chip }) => chip)).toEqual([
        'vs last month',
        'vs 3-mo avg',
        'no comparison',
        'no comparison',
        'no comparison',
      ])
      expect(seen.map(({ sentence }) => sentence.startsWith('No comparison'))).toEqual([false, false, true, true, true])
    })

    it('names the comparison while only the savings rate has none, and says why on that line', () => {
      const noIncomeNow = said(modelOf([...month('2026-01', 1), ...month('2026-02', 3, 0)]), ['prevMonth'])[0]!
      expect(noIncomeNow.chip).toBe('vs last month')
      expect(noIncomeNow.rows[2]).toBe('no income')
      const noIncomeThen = said(modelOf([...month('2026-01', 1, 0), ...month('2026-02', 3)]), ['prevMonth'])[0]!
      expect(noIncomeThen.chip).toBe('vs last month')
      expect(noIncomeThen.rows[2]).toBe('no earlier income')
    })

    it('says no comparison offline while the months to compare the open month with are not on the device', () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date(2026, 1, 10, 12))
      try {
        const model = {
          ...modelOf([...month('2026-01', 1), ...month('2026-02', 3)]),
          savedMonths: new Set(['2026-02']),
        }
        const [seen] = said(model, ['prevMonth'])
        expect(seen!.chip).toBe('no comparison')
        expect(seen!.rows).toEqual(NO_FIGURES)
      } finally {
        vi.useRealTimers()
      }
    })

    it('keeps every choice in the picker, and tells a screen reader that the one in force comes to nothing', () => {
      renderShell()
      expect(choice('Compare against')).toHaveDisplayValue('vs last month')
      expect(choice('Compare against')).toHaveAccessibleDescription('no comparison')
      expect(choice('Period')).not.toHaveAccessibleDescription()
    })
  })

  it('says in words that only paid charges count while Paid only is chosen, and says nothing on Committed', () => {
    renderShell()
    const row = choice('Spending basis').closest('div')?.parentElement as HTMLElement
    const sentences = () => [...row.querySelectorAll('p')].map((p) => p.textContent)

    expect(sentences()).toEqual([])
    expect(screen.queryByText(/Unpaid card charges count/)).toBeNull()

    fireEvent.change(choice('Spending basis'), { target: { value: 'paid' } })
    expect(sentences()).toEqual(['Only paid charges count, matching cash.'])

    fireEvent.change(choice('Spending basis'), { target: { value: 'committed' } })
    expect(sentences()).toEqual([])
  })

  it('fades each side of the line only while there is more of it that way', () => {
    renderShell()
    const strip = choice('Period').closest('div') as HTMLDivElement
    const sides = () => [strip.hasAttribute('data-more-before'), strip.hasAttribute('data-more-after')]
    const size = { scroll: 300, client: 300 }
    Object.defineProperty(strip, 'clientWidth', { configurable: true, get: () => size.client })
    Object.defineProperty(strip, 'scrollWidth', { configurable: true, get: () => size.scroll })
    const resize = () => act(() => resizeObservers.find((o) => o.target && strip.contains(o.target))?.trigger())

    resize()
    expect(sides()).toEqual([false, false])

    // Larger text, or a narrow phone: the chips no longer fit, and the line starts at its start.
    size.scroll = 340
    resize()
    expect(sides()).toEqual([false, true])

    // Scrolled part way, then to the end.
    strip.scrollLeft = 20
    fireEvent.scroll(strip)
    expect(sides()).toEqual([true, true])
    strip.scrollLeft = 40
    fireEvent.scroll(strip)
    expect(sides()).toEqual([true, false])

    // A shorter choice is measured again on its own, with no resize.
    strip.scrollLeft = 0
    size.scroll = 300
    fireEvent.change(choice('Compare against'), { target: { value: 'avg3' } })
    expect(sides()).toEqual([false, false])
  })

  it('brings a chip that takes focus wholly into view', () => {
    renderShell()
    const scrolled: Element[] = []
    const spy = vi.fn(function (this: Element) {
      scrolled.push(this)
    })
    Element.prototype.scrollIntoView = spy
    try {
      fireEvent.focus(choice('Spending basis'))
      expect(scrolled).toEqual([choice('Spending basis').parentElement])
      expect(spy).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' })
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
    }
  })

  it('brings a chip wholly into view a frame after a choice widens it, once the fade it must clear is on', () => {
    const frames: FrameRequestCallback[] = []
    const frame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(callback)
      return frames.length
    })
    const calls: { chip: Element; fading: boolean }[] = []
    Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
      const strip = this.parentElement as HTMLElement
      calls.push({ chip: this, fading: strip.hasAttribute('data-more-after') })
    })
    try {
      renderShell()
      const strip = choice('Period').closest('div') as HTMLDivElement
      Object.defineProperty(strip, 'clientWidth', { configurable: true, get: () => 300 })
      Object.defineProperty(strip, 'scrollWidth', { configurable: true, get: () => 340 })
      frames.length = 0
      expect(calls).toEqual([])

      fireEvent.change(choice('Period'), { target: { value: 'last12' } })
      // Not in the redraw that widens the chip, in which the strip turns its fade on only afterwards.
      expect(calls).toEqual([])
      expect(strip.hasAttribute('data-more-after')).toBe(true)

      act(() => frames.forEach((callback) => callback(0)))
      expect(calls).toEqual([{ chip: choice('Period').parentElement, fading: true }])
    } finally {
      frame.mockRestore()
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
    }
  })

  it('offers only the basis on Spending', () => {
    renderShell()
    fireEvent.click(screen.getByRole('tab', { name: 'Spending' }))

    expect(screen.getAllByRole('combobox').map((c) => c.getAttribute('aria-label'))).toEqual(['Spending basis'])
  })
})

describe('AnalyticsShell on a phone', () => {
  it('serves the same three views with the phone variants of each panel', () => {
    // useIsMobile reads (max-width: 767px); matching it renders the phone panels.
    vi.mocked(window.matchMedia).mockImplementation((query: string) => ({
      matches: query === '(max-width: 767px)',
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
    renderShell()

    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Overview', 'Spending', 'Cash'])

    fireEvent.click(screen.getByRole('tab', { name: 'Spending' }))
    expect(screen.getByRole('radiogroup', { name: 'Group spending by' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: 'Cash' }))
    expect(screen.getByRole('tabpanel')).toHaveAccessibleName('Cash')
  })

  describe('with the clock moving', () => {
    afterEach(() => vi.useRealTimers())

    it('moves the open month on when the day changes, without a remount', () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date(2026, 0, 10, 12))
      renderShell()
      expect(screen.getByText('The open month counts its first 10 days.')).toBeInTheDocument()

      vi.setSystemTime(new Date(2026, 0, 11, 9))
      fireEvent.change(screen.getByRole('combobox', { name: 'Spending basis' }), { target: { value: 'paid' } })
      expect(screen.getByText('The open month counts its first 11 days.')).toBeInTheDocument()
    })
  })
})
