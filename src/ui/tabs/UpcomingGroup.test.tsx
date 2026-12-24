import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeLookup } from '#src/testing/factories.ts'
import { MoneyFormatProvider } from '../hooks/MoneyFormatProvider'
import { ToastContext, type ToastApi } from '../hooks/useToast'
import type { TransactionSeed } from '../actions'
import { resetStoppedSuggestionsForTests } from './stoppedSuggestions'
import { UpcomingGroup, type UpcomingNarrowing } from './UpcomingGroup'
import type { MarkedSuggestion, RecurringMark } from './useRecurringMarks'

function suggestion(overrides: Partial<MarkedSuggestion> = {}): MarkedSuggestion {
  return {
    seriesKey: 'netflix|1|1|expense',
    lastChargeDate: '2026-08-24',
    description: 'Netflix',
    type: 'expense',
    accountId: 1,
    categoryId: 1,
    amountCents: 1500,
    predictedDate: '2026-09-25',
    predictedBudgetMonth: '2026-09',
    filedUnder: '2026-09',
    leadDays: 1,
    ...overrides,
  }
}

const lookup = makeLookup({
  category: () => ({ id: 1, name: 'Subscriptions', monthlyBudgetCents: 0, sortOrder: 0, active: true }),
  categoryName: () => 'Subscriptions',
})

function renderGroup(
  suggestions: MarkedSuggestion[],
  {
    onAdd = vi.fn<(seed: TransactionSeed) => void>(),
    showToast = vi.fn<ToastApi['showToast']>(),
    swipe = false,
    narrowing = null,
  }: {
    onAdd?: (seed: TransactionSeed) => void
    showToast?: ToastApi['showToast']
    swipe?: boolean
    narrowing?: UpcomingNarrowing
  } = {},
) {
  render(
    <MoneyFormatProvider currencyCode="EUR" numberLocale="en-US">
      <ToastContext.Provider value={{ showToast }}>
        <UpcomingGroup
          suggestions={suggestions}
          month="2026-09"
          today="2026-09-24"
          lookup={lookup}
          swipe={swipe}
          onAdd={onAdd}
          narrowing={narrowing}
        />
      </ToastContext.Provider>
    </MoneyFormatProvider>,
  )
  return { onAdd, showToast, group: screen.queryByRole('region', { name: 'Upcoming' }) }
}

/** The row's own button: its text, which opens the sheet of its actions. */
const rowButton = (name: string) => screen.getByRole('button', { name: new RegExp(`^.?${name}`) })

describe('UpcomingGroup', () => {
  beforeEach(() => {
    localStorage.clear()
    resetStoppedSuggestionsForTests()
  })

  it('lists each charge with when it is due, its category, its amount and Add', () => {
    const { group } = renderGroup([suggestion()])
    expect(within(group!).getByRole('heading', { name: 'Upcoming' })).toBeInTheDocument()
    const parts = [...within(group!).getByText('Due tomorrow').parentElement!.children].map((part) => part.textContent)
    expect(parts).toEqual(['Due tomorrow', 'Subscriptions', 'Fri 25 Sept'])
    expect(within(group!).getByText('€15.00')).toBeInTheDocument()
    expect(within(group!).getByRole('button', { name: 'Add Netflix' })).toHaveTextContent('Add')
  })

  it('adds a charge as a new payment on its date, filed under its month', () => {
    const { onAdd } = renderGroup([suggestion()])
    fireEvent.click(screen.getByRole('button', { name: 'Add Netflix' }))
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        description: 'Netflix',
        date: '2026-09-25',
        budgetMonth: '2026-09',
        budgetMonthFixed: true,
      }),
    )
  })

  it('reviews the waiting bank push instead, where one stands for the charge, and says so', () => {
    const push = { description: 'NETFLIX.COM', recommendationId: 'r1' } as TransactionSeed
    const { onAdd } = renderGroup([suggestion({ mark: { push } as RecurringMark })])
    expect(screen.getByText('Captured from your bank')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Review Netflix from your bank' })).toHaveTextContent(/^Review$/)
    fireEvent.click(screen.getByRole('button', { name: 'Review Netflix from your bank' }))
    expect(onAdd).toHaveBeenCalledWith(push)
    fireEvent.click(rowButton('Netflix'))
    expect(
      within(screen.getByRole('dialog', { name: 'Netflix' })).getByRole('button', { name: 'Review from your bank' }),
    ).toBeInTheDocument()
  })

  it('opens every action from a tap on the row, with the whole date, for a keyboard, a mouse or a screen reader', () => {
    renderGroup([suggestion()])
    fireEvent.click(rowButton('Netflix'))
    const sheet = screen.getByRole('dialog', { name: 'Netflix' })
    expect(sheet).toHaveTextContent('Due tomorrow · Fri 25 Sept')
    expect(within(sheet).getByRole('button', { name: 'Add' })).toBeInTheDocument()
    expect(within(sheet).getByRole('button', { name: 'Dismiss' })).toBeInTheDocument()
    expect(within(sheet).getByRole('button', { name: 'Stop suggesting' })).toBeInTheDocument()
  })

  it('dismisses from the sheet, closes it, and offers to undo', () => {
    const { showToast } = renderGroup([suggestion(), suggestion({ description: 'Gym', seriesKey: 'gym' })])
    fireEvent.click(rowButton('Netflix'))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Netflix' })).getByRole('button', { name: 'Dismiss' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add Netflix' })).not.toBeInTheDocument()
    expect(showToast).toHaveBeenCalledWith('Dismissed Netflix', 'info', expect.objectContaining({ label: 'Undo' }))
  })

  it('stops suggesting from the sheet, which takes the series out of what is due', () => {
    const { showToast } = renderGroup([suggestion()])
    fireEvent.click(rowButton('Netflix'))
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Netflix' })).getByRole('button', { name: 'Stop suggesting' }),
    )

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(showToast).toHaveBeenCalledWith(
      'Stopped suggesting Netflix',
      'info',
      expect.objectContaining({ label: 'Undo' }),
    )
    expect(localStorage.getItem('expense:stopped-recurring')).toContain('netflix|1|1|expense')
  })

  it('keeps Dismiss and Stop behind the row, out of reach, until a swipe uncovers them', () => {
    renderGroup([suggestion()], { swipe: true })
    expect(screen.getByText('Dismiss')).toBeInTheDocument()
    expect(screen.getByText('Stop')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Stop suggesting Netflix' })).toBeNull()
  })

  it('keeps three rows in view and folds the rest once there are more than four', () => {
    renderGroup(['A', 'B', 'C', 'D', 'E'].map((name) => suggestion({ description: name, seriesKey: name })))
    expect(screen.getByRole('button', { name: 'Show 2 more' })).toHaveAttribute('aria-expanded', 'false')
  })

  it('draws nothing once every charge is dismissed', () => {
    localStorage.setItem('expense:dismissed-recurring', JSON.stringify(['Netflix|1|1|expense|2026-09']))
    const { group } = renderGroup([suggestion()])
    expect(group).toBeNull()
  })

  describe('a swipe on a touch screen', () => {
    let now = 0
    beforeEach(() => {
      now = 0
      vi.spyOn(performance, 'now').mockImplementation(() => now)
    })
    afterEach(() => vi.restoreAllMocks())

    /** jsdom has no TouchEvent constructor; the handlers only read `touches[0]`. */
    function touch(
      type: 'touchstart' | 'touchmove' | 'touchend',
      el: Element,
      x = 0,
    ) {
      const event = new Event(type, { bubbles: true, cancelable: true })
      Object.defineProperty(event, 'touches', { value: type === 'touchend' ? [] : [{ clientX: x, clientY: 0 }] })
      fireEvent(el, event)
    }

    function swipeOpen() {
      const slide = document.querySelector<HTMLElement>('[class*="swipeSlide"]')!
      touch('touchstart', slide, 300)
      now += 300
      touch('touchmove', slide, 100)
      touch('touchend', slide)
    }

    it('uncovers Dismiss and Stop, and either acts and closes the row again', () => {
      const { showToast } = renderGroup([suggestion()], { swipe: true })
      swipeOpen()

      fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))

      expect(showToast).toHaveBeenCalledWith('Dismissed Netflix', 'info', expect.objectContaining({ label: 'Undo' }))
    })

    it('closes the uncovered row on a tap rather than opening its sheet', () => {
      renderGroup([suggestion()], { swipe: true })
      swipeOpen()
      expect(screen.getByRole('button', { name: 'Stop suggesting Netflix' })).toBeInTheDocument()

      fireEvent.click(rowButton('Netflix'))
      fireEvent.click(rowButton('Netflix'))

      expect(screen.queryByRole('button', { name: 'Stop suggesting Netflix' })).toBeNull()
      expect(screen.queryByRole('dialog')).toBeNull()
    })

    it('does nothing on a screen without touch', () => {
      renderGroup([suggestion()], { swipe: false })
      swipeOpen()
      expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull()
    })
  })

  it('unfolds the rest of a long group on Show more', () => {
    renderGroup(['A', 'B', 'C', 'D', 'E'].map((name) => suggestion({ description: name, seriesKey: name })))
    fireEvent.click(screen.getByRole('button', { name: 'Show 2 more' }))
    expect(screen.getByRole('button', { name: 'Show fewer' })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: 'Add E' })).toBeInTheDocument()
  })

  describe('with the list narrowed', () => {
    const due = [suggestion(), suggestion({ description: 'Gym', seriesKey: 'gym', amountCents: 3500 })]

    it('shows the charges a search matches by description, as the list shows the payments it matches', () => {
      renderGroup(due, { narrowing: { query: 'gym', amount: undefined } })
      expect(screen.getByRole('button', { name: 'Add Gym' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Add Netflix' })).toBeNull()
    })

    it('matches the amount the search reads as', () => {
      renderGroup(due, { narrowing: { query: '35', amount: { fromCents: 3500, toCents: 3599 } } })
      expect(screen.getByRole('button', { name: 'Add Gym' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Add Netflix' })).toBeNull()
    })

    it('draws nothing when the search matches no charge', () => {
      const { group } = renderGroup(due, { narrowing: { query: 'rent', amount: undefined } })
      expect(group).toBeNull()
    })

    it('says how many are due and hidden while other filters are on, and nothing more', () => {
      renderGroup(due, { narrowing: 'filtered' })
      expect(screen.getByText('2 charges due, hidden while filters are on.')).toBeInTheDocument()
      expect(screen.queryByRole('region', { name: 'Upcoming' })).toBeNull()
    })

    it('says charge, not charges, for one, and nothing once none is due', () => {
      renderGroup([suggestion()], { narrowing: 'filtered' })
      expect(screen.getByText('1 charge due, hidden while filters are on.')).toBeInTheDocument()
    })
  })

  describe('where the keyboard goes after a charge is put away', () => {
    it('goes to the row that takes the dismissed one\u2019s place, not to a button hidden behind it', async () => {
      renderGroup([suggestion(), suggestion({ description: 'Gym', seriesKey: 'gym' })], { swipe: true })
      fireEvent.click(rowButton('Netflix'))
      fireEvent.click(within(screen.getByRole('dialog', { name: 'Netflix' })).getByRole('button', { name: 'Dismiss' }))
      await waitFor(() => expect(document.activeElement).toBe(rowButton('Gym')))
    })

    it('goes to the list\u2019s bar once the last charge has gone', async () => {
      const bar = document.createElement('div')
      bar.id = 'txn-results'
      const filters = document.createElement('button')
      bar.append(filters)
      document.body.append(bar)
      renderGroup([suggestion()])
      fireEvent.click(rowButton('Netflix'))
      fireEvent.click(within(screen.getByRole('dialog', { name: 'Netflix' })).getByRole('button', { name: 'Dismiss' }))
      await waitFor(() => expect(document.activeElement).toBe(filters))
      bar.remove()
    })
  })
})
