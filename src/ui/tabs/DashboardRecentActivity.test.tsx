import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Transaction } from '#src/domain/types.ts'
import { makeActions } from '#src/testing/makeActions.ts'
import { makeDataset, makeTransaction } from '#src/testing/factories.ts'
import { buildExpenseModel } from '../buildExpenseModel'
import type { ExpenseModel } from '../expenseModel'
import { DashboardRecentActivity } from './DashboardRecentActivity'

const row = (
  id: number,
  description: string,
  date: string,
): Transaction =>
  makeTransaction({ id, description, date, budgetMonth: date.slice(0, 7), createdAt: `2026-01-01T00:00:0${id}Z` })

const held = makeDataset({
  transactions: [
    row(3, 'Held newest', '2026-03-10'),
    row(2, 'Held middle', '2026-02-10'),
    row(1, 'Held oldest', '2026-01-10'),
  ],
})
const server = [row(40, 'Server one', '2020-05-01'), row(39, 'Server two', '2020-04-01')]

function model(recent?: ExpenseModel['recent']): ExpenseModel {
  return { ...buildExpenseModel(held), ...(recent ? { recent } : {}) }
}

const shown = () => screen.queryAllByText(/^(Held|Server)/).map((el) => el.textContent)

describe('DashboardRecentActivity', () => {
  it('does not point a read-only viewer at a + they do not have', () => {
    render(<DashboardRecentActivity month="2026-03" model={buildExpenseModel(makeDataset())} />)
    expect(screen.getByText('No transactions yet.')).toBeInTheDocument()
    expect(screen.queryByText(/Tap \+/)).toBeNull()
  })

  it('says what to do when the account has no transactions, not that filters matched nothing', () => {
    render(<DashboardRecentActivity month="2026-03" model={buildExpenseModel(makeDataset())} actions={makeActions()} />)
    expect(screen.getByText('No transactions yet. Tap + to add one.')).toBeInTheDocument()
    expect(screen.queryByText(/match these filters/)).toBeNull()
  })

  it('lists the rows it holds when the model holds every row', () => {
    render(<DashboardRecentActivity month="2026-03" model={model()} />)
    expect(shown()).toEqual(['Held newest', 'Held middle', 'Held oldest'])
  })

  it('lists what the server says when the model holds only a window, each list from its own read', async () => {
    const latest = vi.fn(() => Promise.resolve(server))
    const added = vi.fn(() => Promise.resolve([server[1]!]))
    render(<DashboardRecentActivity month="2026-03" model={model({ latest, added })} />)
    await waitFor(() => expect(shown()).toEqual(['Server one', 'Server two']))
    expect(added).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('radio', { name: 'Recently added' }))
    await waitFor(() => expect(shown()).toEqual(['Server two']))
    expect(added).toHaveBeenCalledOnce()
  })

  it('lists the rows it holds until the server has answered, and when it cannot', async () => {
    let fail!: () => void
    const latest = vi.fn(() => new Promise<Transaction[]>((_, reject) => (fail = () => reject(new Error('offline')))))
    render(<DashboardRecentActivity month="2026-03" model={model({ latest, added: latest })} />)
    expect(shown()).toEqual(['Held newest', 'Held middle', 'Held oldest'])
    await act(() => {
      fail()
      return Promise.resolve()
    })
    expect(shown()).toEqual(['Held newest', 'Held middle', 'Held oldest'])
  })

  it('reads again when the rows it holds change, so a write shows', async () => {
    const latest = vi.fn(() => Promise.resolve(server))
    const recent = { latest, added: latest }
    const view = render(<DashboardRecentActivity month="2026-03" model={model(recent)} />)
    await waitFor(() => expect(latest).toHaveBeenCalledTimes(1))
    view.rerender(
      <DashboardRecentActivity
        month="2026-03"
        model={{ ...model(recent), dataset: { ...held, transactions: held.transactions.slice(1) } }}
      />,
    )
    await waitFor(() => expect(latest).toHaveBeenCalledTimes(2))
  })

  it('shows the budget month only on the rows of another month than the one on screen', () => {
    render(<DashboardRecentActivity month="2026-03" model={model()} />)
    expect(screen.getByText('Held newest').closest('button')).not.toHaveTextContent(/'26/)
    expect(screen.getByText('Held middle').closest('button')).toHaveTextContent("Feb '26")
    expect(screen.getByText('Held oldest').closest('button')).toHaveTextContent("Jan '26")
    expect(screen.queryByText("Mar '26")).toBeNull()
  })

  it('leaves it off every row when every row is of the month on screen, one dated in the month before included', () => {
    const march = makeDataset({
      transactions: [
        row(3, 'Held newest', '2026-03-10'),
        makeTransaction({ id: 2, description: 'Held moved', date: '2026-02-28', budgetMonth: '2026-03' }),
      ],
    })
    render(<DashboardRecentActivity month="2026-03" model={buildExpenseModel(march)} />)
    expect(screen.getByText('Held moved')).toBeInTheDocument()
    expect(screen.queryByText("Mar '26")).toBeNull()
  })

  it('shows it only on last month\u2019s rows in the first days of a month, while they are still among the latest', () => {
    const april = makeDataset({
      transactions: [row(5, 'Held first of April', '2026-04-01'), row(4, 'Held end of March', '2026-03-31')],
    })
    render(<DashboardRecentActivity month="2026-04" model={buildExpenseModel(april)} />)
    expect(screen.queryByText("Apr '26")).toBeNull()
    expect(screen.getByText('Held end of March').closest('button')).toHaveTextContent("Mar '26")
  })
})
