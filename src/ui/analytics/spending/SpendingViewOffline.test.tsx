import { fireEvent, render, screen } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { buildExpenseModel } from '#src/ui/buildExpenseModel.ts'
import { makeDataset, makeLabel, makeTransaction } from '#src/testing/factories.ts'
import type { ExpenseModel } from '#src/ui/useExpenseData.ts'
import { SpendingView } from './SpendingView'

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

const GROUPS = "These groups aren't available offline for this month. Reconnect to see them."
const ITEMS = "Item counts aren't available offline for this month."
const ROWS = "These transactions aren't available offline. Reconnect to see them."
const CHANGES = "The changes compare with months that aren't available offline. Reconnect to see them."
const CHIP = /[▲▼]\s*\d+%/

/**
 * Rent once and coffee three times in February, a shop in March: by items Coffee leads, by amount Rent does. Online
 * when no months are given.
 */
function offline(saved?: string[]): ExpenseModel {
  const row = (
    id: number,
    month: string,
    categoryId: number,
    description: string,
    amountCents: number,
  ) => makeTransaction({ id, date: `${month}-0${id}`, budgetMonth: month, categoryId, description, amountCents })
  const model = buildExpenseModel(
    makeDataset({
      categories: [
        { id: 1, name: 'Rent', monthlyBudgetCents: 0, sortOrder: 0, active: true },
        { id: 2, name: 'Coffee', monthlyBudgetCents: 0, sortOrder: 1, active: true },
      ],
      labels: [makeLabel({ id: 1, name: 'Porto trip' })],
      transactions: [
        row(1, '2026-02', 1, 'rent', 120_000),
        row(2, '2026-02', 2, 'flat white', 400),
        row(3, '2026-02', 2, 'flat white', 400),
        row(4, '2026-02', 2, 'flat white', 400),
        { ...row(5, '2026-03', 2, 'shop', 9_000), labelIds: [1] },
      ],
    }),
  )
  return saved ? { ...model, savedMonths: new Set(saved) } : model
}

const show = (
  model: ExpenseModel,
  month: string,
) => render(<SpendingView model={model} month={month} basis="committed" today="2026-03-20" openMonth="2026-03" />)

const order = () => screen.getAllByRole('button', { expanded: false }).map((b) => b.textContent ?? '')

describe('SpendingView offline, on a copy that has the rows of some months only', () => {
  it('shows a month’s category amounts without its item counts, in order of amount, and no biggest expenses', () => {
    show(offline(['2026-03']), '2026-02')
    expect(screen.getByText(ITEMS)).toBeInTheDocument()
    expect(screen.queryByText(/\d items?$/)).toBeNull()
    expect(screen.queryByRole('radio', { name: 'By items' })).toBeNull()
    expect(order()[0]).toContain('Rent')
    fireEvent.click(screen.getByRole('button', { name: /Rent/ }))
    expect(screen.getByText(ROWS)).toBeInTheDocument()
    expect(screen.queryByText('Biggest this month')).toBeNull()
  })

  it('says a grouping that reads rows is not saved, for the month or a month in its trend', () => {
    show(offline(['2026-03']), '2026-03')
    fireEvent.click(screen.getByRole('radio', { name: 'Label' }))
    expect(screen.getByText(GROUPS)).toBeInTheDocument()
    expect(screen.queryByText('Porto trip')).toBeNull()
    expect(screen.queryByText(/tap a row/)).toBeNull()
  })

  it('shows everything where every month it reads is saved', () => {
    show(offline(['2026-02', '2026-03']), '2026-03')
    fireEvent.click(screen.getByRole('radio', { name: 'Label' }))
    expect(screen.getByText('Porto trip')).toBeInTheDocument()
    expect(screen.queryByText(GROUPS)).toBeNull()
    fireEvent.click(screen.getByRole('radio', { name: 'Category' }))
    expect(screen.getByText('1 item')).toBeInTheDocument()
    expect(screen.queryByText(ITEMS)).toBeNull()
    expect(screen.getByRole('radio', { name: 'By items' })).toBeInTheDocument()
  })

  it('by category on the open month, shows its amounts without the changes when a month before is not saved', () => {
    show(offline(['2026-03']), '2026-03')
    expect(screen.getByText(CHANGES)).toBeInTheDocument()
    expect(screen.queryByText(GROUPS)).toBeNull()
    expect(screen.getByText(/tap a row/)).toBeInTheDocument()
    expect(order()[0]).toContain('Coffee')
    expect(screen.getByText('1 item')).toBeInTheDocument()
    expect(screen.queryByText(CHIP)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Coffee/ }))
    expect(screen.getByText('Biggest this month')).toBeInTheDocument()
  })

  it('by category on the open month, shows no list when the month itself is not saved', () => {
    show(offline(['2026-02']), '2026-03')
    expect(screen.getByText(GROUPS)).toBeInTheDocument()
    expect(screen.queryByText(CHANGES)).toBeNull()
    expect(screen.queryByRole('button', { name: /Coffee/ })).toBeNull()
  })

  it('by category, shows the changes where every month is saved, and online', () => {
    for (const model of [offline(['2026-02', '2026-03']), offline()]) {
      const { unmount } = show(model, '2026-03')
      expect(screen.getAllByText(CHIP).length).toBeGreaterThan(0)
      expect(screen.queryByText(CHANGES)).toBeNull()
      expect(screen.queryByText(GROUPS)).toBeNull()
      unmount()
    }
  })
})
