import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { ExpenseDataset, Transaction } from '#src/types.ts'
import { makeDataset, makeFlag } from '#src/testing/factories.ts'
import { buildLookup } from '../format'
import { MoneyFormatProvider } from '../hooks/MoneyFormatProvider'
import type { ExpenseModel } from '../expenseModel'
import { FlaggedCard } from './FlaggedCard'
import styles from './FlaggedCard.module.css'

const work = makeFlag({ id: 1, name: 'Work travel', description: 'Reimbursable', sortOrder: 0 })
const tax = makeFlag({ id: 2, name: 'Tax deductible', color: '#10b981', sortOrder: 1 })

let seq = 0
function txn(overrides: Partial<Transaction> = {}): Transaction {
  seq += 1
  return {
    id: seq,
    date: '2026-05-01',
    budgetMonth: '2026-05',
    description: 'Hotel',
    accountId: 1,
    categoryId: 1,
    type: 'expense',
    amountCents: 10_000,
    cancelled: false,
    status: 'posted',
    ...overrides,
  }
}

function modelFor(dataset: ExpenseDataset): ExpenseModel {
  return {
    dataset,
    lookup: buildLookup(dataset),
    descriptionIndex: { search: () => [], resolve: () => undefined },
    months: [],
  }
}

function renderCard(
  dataset: ExpenseDataset,
  filterLocked = false,
  month = '2026-05',
) {
  const onFilterByFlag = vi.fn()
  const onLockedFilterPress = vi.fn()
  const onManage = vi.fn()
  const onOpenReport = vi.fn()
  const onSettle = vi.fn()
  const onClearFlag = vi.fn()
  const onClearGroup = vi.fn()
  render(
    <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
      <FlaggedCard
        model={modelFor(dataset)}
        month={month}
        onFilterByFlag={onFilterByFlag}
        filterLocked={filterLocked}
        onLockedFilterPress={onLockedFilterPress}
        onOpenReport={onOpenReport}
        onSettle={onSettle}
        onManage={onManage}
        onClearFlag={onClearFlag}
        onClearGroup={onClearGroup}
      />
    </MoneyFormatProvider>,
  )
  return { onFilterByFlag, onLockedFilterPress, onManage, onOpenReport, onSettle, onClearFlag, onClearGroup }
}

describe('FlaggedCard', () => {
  it('renders nothing when nothing is flagged', () => {
    const { container } = render(
      <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
        <FlaggedCard
          month="2026-05"
          model={modelFor(makeDataset({ flags: [work] }))}
          onFilterByFlag={vi.fn()}
          onOpenReport={vi.fn()}
          onSettle={vi.fn()}
          onManage={vi.fn()}
        />
      </MoneyFormatProvider>,
    )

    expect(container).toBeEmptyDOMElement()
  })

  it('shows one group per flag with its count and description', () => {
    renderCard(
      makeDataset({
        flags: [work, tax],
        transactions: [txn({ flagId: 1 }), txn({ flagId: 1 }), txn({ flagId: 2 })],
      }),
    )

    expect(screen.getByText('Work travel')).toBeInTheDocument()
    expect(screen.getByText('Reimbursable')).toBeInTheDocument()
    expect(screen.getByText('2 items')).toBeInTheDocument()
    expect(screen.getByText('1 item')).toBeInTheDocument()
  })

  it('starts collapsed, so it costs one row above the month\u2019s transactions', () => {
    renderCard(makeDataset({ flags: [work], transactions: [txn({ flagId: 1 })] }))

    expect(screen.getByText('Work travel')).not.toBeVisible()
  })

  it('rolls every flag up into one line while collapsed', () => {
    renderCard(
      makeDataset({
        flags: [work, tax],
        transactions: [txn({ flagId: 1, amountCents: 10_000 }), txn({ flagId: 2, amountCents: 5_000 })],
      }),
    )

    // The question the feature exists for is the cross-flag total; before this
    // the user had to add the per-flag figures themselves.
    expect(screen.getByText('2 items across 2 flags')).toBeVisible()
    expect(screen.getByText('150,00 €')).toBeVisible()
  })

  it('signs a group total when its refunds outweigh its expenses', async () => {
    // totalCents is documented as "signed the same way the Transactions tab's own
    // Net spend line is" (flagGroups.ts) — a lone refund goes negative, which used to
    // render as a plain positive amount, indistinguishable from money still owed. With
    // one flag the group total and the cross-flag rollup are the same figure, so both
    // Money elements the fix touches show it.
    renderCard(
      makeDataset({
        flags: [work],
        transactions: [txn({ flagId: 1, type: 'refund', amountCents: 7_000 })],
      }),
    )

    await userEvent.click(screen.getByText(/across 1 flag/))
    expect(screen.getAllByText('−70,00 €')).toHaveLength(2)
  })

  it('signs the cross-flag rollup the same way', () => {
    renderCard(
      makeDataset({
        flags: [work, tax],
        transactions: [
          txn({ flagId: 1, type: 'expense', amountCents: 3_000 }),
          txn({ flagId: 2, type: 'refund', amountCents: 10_000 }),
        ],
      }),
    )

    expect(screen.getByText('−70,00 €')).toBeVisible()
  })

  it('says it is not scoped to the selected month', () => {
    // Every sibling card on this tab is month-scoped and the header above reads
    // a single month, so the card has to declare that it is not.
    renderCard(makeDataset({ flags: [work], transactions: [txn({ flagId: 1 })] }))

    expect(screen.getByText(/All months, not just this one/)).toBeVisible()
  })

  it('keeps a group collapsed until it is opened', async () => {
    renderCard(makeDataset({ flags: [work], transactions: [txn({ flagId: 1, description: 'Madrid hotel' })] }))

    await userEvent.click(screen.getByText(/across 1 flag/))
    expect(screen.queryByText('Madrid hotel')).not.toBeVisible()

    await userEvent.click(screen.getByText('Work travel'))

    expect(screen.getByText('Madrid hotel')).toBeVisible()
  })

  it('leaves an archived flag out, which is how a settled claim stops nagging', () => {
    const { container } = render(
      <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
        <FlaggedCard
          month="2026-05"
          model={modelFor(makeDataset({ flags: [{ ...work, active: false }], transactions: [txn({ flagId: 1 })] }))}
          onFilterByFlag={vi.fn()}
          onOpenReport={vi.fn()}
          onSettle={vi.fn()}
          onManage={vi.fn()}
        />
      </MoneyFormatProvider>,
    )

    expect(container).toBeEmptyDOMElement()
  })

  it('asks to filter the list to a flag', async () => {
    const { onFilterByFlag } = renderCard(makeDataset({ flags: [work], transactions: [txn({ flagId: 1 })] }))

    await userEvent.click(screen.getByText(/across 1 flag/))
    await userEvent.click(screen.getByText('Work travel'))
    await userEvent.click(screen.getByRole('button', { name: 'Filter by flag' }))

    expect(onFilterByFlag).toHaveBeenCalledWith(1)
  })

  it('keeps the same label regardless of how many are hidden from the preview', async () => {
    // A count in the label made its width unpredictable, which is exactly what
    // the fixed-width layout below it needs not to happen.
    const many = Array.from({ length: 8 }, () => txn({ flagId: 1 }))
    renderCard(makeDataset({ flags: [work], transactions: many }))

    await userEvent.click(screen.getByText(/across 1 flag/))
    await userEvent.click(screen.getByText('Work travel'))

    expect(screen.getByRole('button', { name: 'Filter by flag' })).toBeInTheDocument()
  })

  it('opens the flag manager', async () => {
    const { onManage } = renderCard(makeDataset({ flags: [work], transactions: [txn({ flagId: 1 })] }))

    await userEvent.click(screen.getByText(/across 1 flag/))
    await userEvent.click(screen.getByRole('button', { name: 'Manage flags' }))

    expect(onManage).toHaveBeenCalled()
  })

  it('ignores a transaction whose flag no longer exists', () => {
    const { container } = render(
      <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
        <FlaggedCard
          month="2026-05"
          model={modelFor(makeDataset({ flags: [], transactions: [txn({ flagId: 99 })] }))}
          onFilterByFlag={vi.fn()}
          onOpenReport={vi.fn()}
          onSettle={vi.fn()}
          onManage={vi.fn()}
        />
      </MoneyFormatProvider>,
    )

    expect(container).toBeEmptyDOMElement()
  })

  it('opens the expense report for a flag', async () => {
    const { onOpenReport } = renderCard(makeDataset({ flags: [work], transactions: [txn({ flagId: 1 })] }))

    await userEvent.click(screen.getByText(/across 1 flag/))
    await userEvent.click(screen.getByText('Work travel'))
    await userEvent.click(screen.getByRole('button', { name: 'Expense report' }))

    expect(onOpenReport).toHaveBeenCalledWith(1)
  })
})

describe('FlaggedCard — recording a reimbursement', () => {
  it('offers to settle a claim that still has something outstanding', async () => {
    const { onSettle } = renderCard(
      makeDataset({ flags: [work], transactions: [txn({ flagId: 1, amountCents: 10_000 })] }),
    )

    await userEvent.click(screen.getByText('Work travel'))
    await userEvent.click(screen.getByRole('button', { name: 'Record reimbursement' }))

    expect(onSettle).toHaveBeenCalledWith(expect.objectContaining({ totalCents: 10_000 }))
  })

  it('offers nothing to settle once the claim is square', async () => {
    // The amount would prefill 0,00 €, which the form rejects for being zero —
    // so the button could only ever fail.
    const { onSettle } = renderCard(
      makeDataset({
        flags: [work],
        transactions: [
          txn({ flagId: 1, amountCents: 10_000 }),
          txn({ flagId: 1, amountCents: 10_000, type: 'refund' }),
        ],
      }),
    )

    await userEvent.click(screen.getByText('Work travel'))

    expect(screen.queryByRole('button', { name: 'Record reimbursement' })).not.toBeInTheDocument()
    expect(onSettle).not.toHaveBeenCalled()
  })
})

describe('FlaggedCard — flags that are not about being paid back', () => {
  const notes = makeFlag({ id: 2, name: 'Tax deductible', reimbursable: false, sortOrder: 1 })

  it('offers no expense report for a flag nobody owes you on', async () => {
    // Otherwise it produces a document headed EXPENSE REPORT with a signature
    // line, addressed to nobody, for money that is not coming.
    renderCard(makeDataset({ flags: [notes], transactions: [txn({ flagId: 2 })] }))

    await userEvent.click(screen.getByText('Tax deductible'))

    expect(screen.queryByRole('button', { name: 'Expense report' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Record reimbursement' })).not.toBeInTheDocument()
  })

  it('still shows the group, since it is still something you flagged', async () => {
    renderCard(makeDataset({ flags: [notes], transactions: [txn({ flagId: 2 })] }))

    expect(screen.getByText('Tax deductible')).toBeInTheDocument()
    await userEvent.click(screen.getByText('Tax deductible'))
    expect(screen.getByRole('button', { name: 'Filter by flag' })).toBeInTheDocument()
  })
})

describe('FlaggedCard — clearing a flag', () => {
  it('clears one transaction without opening the editor', async () => {
    const { onClearFlag } = renderCard(
      makeDataset({ flags: [work], transactions: [txn({ flagId: 1, description: 'Madrid hotel' })] }),
    )

    await userEvent.click(screen.getByText(/across 1 flag/))
    await userEvent.click(screen.getByText('Work travel'))
    await userEvent.click(screen.getByRole('button', { name: 'Clear flag' }))

    expect(onClearFlag).toHaveBeenCalledWith(expect.objectContaining({ description: 'Madrid hotel' }))
  })

  it('asks to clear every transaction in the group at once', async () => {
    const { onClearGroup } = renderCard(
      makeDataset({
        flags: [work],
        transactions: [txn({ flagId: 1 }), txn({ flagId: 1 })],
      }),
    )

    await userEvent.click(screen.getByText(/across 1 flag/))
    await userEvent.click(screen.getByText('Work travel'))
    await userEvent.click(screen.getByRole('button', { name: 'Clear all in this group' }))

    expect(onClearGroup).toHaveBeenCalledWith(expect.objectContaining({ count: 2 }))
  })

  it('offers no clear actions when the callbacks are not passed', async () => {
    render(
      <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
        <FlaggedCard
          month="2026-05"
          model={modelFor(makeDataset({ flags: [work], transactions: [txn({ flagId: 1 })] }))}
          onFilterByFlag={vi.fn()}
          onOpenReport={vi.fn()}
          onSettle={vi.fn()}
          onManage={vi.fn()}
        />
      </MoneyFormatProvider>,
    )

    await userEvent.click(screen.getByText(/across 1 flag/))
    await userEvent.click(screen.getByText('Work travel'))

    expect(screen.queryByRole('button', { name: 'Clear flag' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Clear all in this group' })).not.toBeInTheDocument()
  })
})

describe('FlaggedCard while rows are being selected', () => {
  it('says why instead of jumping the list to a flag', async () => {
    // Jumping rewrites the list's flag and date filters, which selection locks, and the
    // locked filters would then have no way back until the selection was cancelled.
    const { onFilterByFlag, onLockedFilterPress } = renderCard(
      makeDataset({ flags: [work], transactions: [txn({ flagId: 1 })] }),
      true,
    )
    const jump = screen.getByRole('button', { name: 'Filter by flag' })

    expect(jump).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(jump)
    expect(onFilterByFlag).not.toHaveBeenCalled()
    expect(onLockedFilterPress).toHaveBeenCalledTimes(1)
  })

  describe('the budget month on a preview row', () => {
    it('is left off when every row shown is in the month on screen', () => {
      renderCard(makeDataset({ flags: [work], transactions: [txn({ flagId: 1 }), txn({ flagId: 1 })] }))
      expect(screen.queryByText("May '26")).toBeNull()
    })

    it('is on every row once one shown is of another month', () => {
      renderCard(
        makeDataset({
          flags: [work],
          transactions: [txn({ flagId: 1 }), txn({ flagId: 1, date: '2026-04-20', budgetMonth: '2026-04' })],
        }),
      )
      expect(screen.getByText("May '26")).toBeInTheDocument()
      expect(screen.getByText("Apr '26")).toBeInTheDocument()
    })

    it('is on every row in the first days of a month, when last month\u2019s rows are still in the preview', () => {
      renderCard(
        makeDataset({
          flags: [work],
          transactions: [
            txn({ flagId: 1, date: '2026-06-01', budgetMonth: '2026-06' }),
            txn({ flagId: 1, date: '2026-05-30', budgetMonth: '2026-05' }),
          ],
        }),
        false,
        '2026-06',
      )
      expect(screen.getByText("Jun '26")).toBeInTheDocument()
      expect(screen.getByText("May '26")).toBeInTheDocument()
    })

    it('is decided for each flag on its own', () => {
      renderCard(
        makeDataset({
          flags: [work, tax],
          transactions: [
            txn({ flagId: 1, description: 'Calm' }),
            txn({ flagId: 2, description: 'Mixed now' }),
            txn({ flagId: 2, description: 'Mixed then', date: '2026-04-20', budgetMonth: '2026-04' }),
          ],
        }),
      )
      expect(screen.getByText('Calm').closest('button')).not.toHaveTextContent("May '26")
      expect(screen.getByText('Mixed now').closest('button')).toHaveTextContent("May '26")
    })
  })
})

describe('FlaggedCard drawn bare, inside the Flagged sheet', () => {
  it('has no heading of its own and shows every group at once, with the line that totals them', () => {
    render(
      <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
        <FlaggedCard
          bare
          month="2026-05"
          model={modelFor(makeDataset({ flags: [work, tax], transactions: [txn({ flagId: 1 }), txn({ flagId: 2 })] }))}
          onFilterByFlag={vi.fn()}
          onOpenReport={vi.fn()}
          onSettle={vi.fn()}
          onManage={vi.fn()}
        />
      </MoneyFormatProvider>,
    )
    expect(screen.queryByRole('heading', { name: 'Flagged' })).toBeNull()
    expect(screen.getByText('2 items across 2 flags')).toBeVisible()
    expect(screen.getByText('Work travel')).toBeVisible()
    expect(screen.getByText('Tax deductible')).toBeVisible()
  })
})

describe('FlaggedCard — one surface', () => {
  it('puts a group’s actions on one line, in the order the keyboard and a screen reader meet them', async () => {
    renderCard(makeDataset({ flags: [work], transactions: [txn({ flagId: 1 })] }))

    await userEvent.click(screen.getByText('Work travel'))

    const line = screen.getByRole('button', { name: 'Filter by flag' }).parentElement!
    expect(line).toHaveClass(styles.groupActions!)
    expect(Array.from(line.children, (button) => button.textContent)).toEqual([
      'Filter by flag',
      'Expense report',
      'Record reimbursement',
      'Clear all in this group',
    ])
  })
})
