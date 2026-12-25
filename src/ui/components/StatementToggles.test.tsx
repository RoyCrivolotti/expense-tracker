import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Account, AccountStatement } from '#src/types.ts'
import { makeDataset, makeTransaction } from '#src/testing/factories.ts'
import { buildLookup } from '../format'
import { EXIT_MS, setMotionDisabledForTests } from '../hooks/motion'
import type { ExpenseModel } from '../expenseModel'
import { StatementToggles } from './StatementToggles'
import rowStyles from './StatementSummaryRow.module.css'
import styles from './StatementToggles.module.css'

// The native date input takes a new value in one step; the popover fallback has to be
// clicked through.
vi.mock('../hooks/isNativeDatePicker', () => ({ isNativeDatePicker: () => true }))

const ACCOUNTS: Account[] = [
  { id: 1, name: 'Main Debit', kind: 'debit', settlement: 'immediate', active: true },
  { id: 2, name: 'Iberia Icon', kind: 'credit', settlement: 'deferred', active: true },
]

const PAID_JUNE: AccountStatement = { accountId: 2, yearMonth: '2026-06', paid: true, paidOn: '2026-06-15' }

/** Only June has a charge on the card, so May's statement has nothing to open. */
function modelWith(statements: AccountStatement[] = []): ExpenseModel {
  const dataset = makeDataset({
    accounts: ACCOUNTS,
    transactions: [
      makeTransaction({
        id: 1,
        accountId: 2,
        date: '2026-06-03',
        budgetMonth: '2026-06',
        amountCents: 137_345,
      }),
    ],
    accountStatements: statements,
  })
  return {
    dataset,
    lookup: buildLookup(dataset),
    descriptionIndex: { search: () => [], resolve: () => undefined },
    months: ['2026-05', '2026-06'],
  }
}

async function openJune(
  statements: AccountStatement[] = [],
  onToggle = vi.fn().mockResolvedValue(undefined),
) {
  const user = userEvent.setup()
  render(<StatementToggles model={modelWith(statements)} onToggle={onToggle} />)
  await user.click(screen.getByRole('button', { name: /^June 2026/ }))
  return { user, onToggle, sheet: screen.getByRole('dialog', { name: 'Iberia Icon statement' }) }
}

describe('StatementToggles', () => {
  beforeEach(() => {
    // Marking a statement paid dates it today, so the day has to hold still.
    vi.setSystemTime(new Date(2026, 5, 20, 12))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('opens the sheet of the month that was pressed and marks it paid today, then closes', async () => {
    const { user, onToggle, sheet } = await openJune()

    expect(within(sheet).getByText('June 2026')).toBeInTheDocument()
    await user.click(within(sheet).getByRole('button', { name: 'Mark as paid' }))

    expect(onToggle).toHaveBeenCalledWith(2, '2026-06', true, '2026-06-20')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('marks a paid month due again, without a paid date, and closes the sheet', async () => {
    const { user, onToggle, sheet } = await openJune([PAID_JUNE])

    await user.click(within(sheet).getByRole('button', { name: 'Mark as due' }))

    expect(onToggle).toHaveBeenCalledWith(2, '2026-06', false, undefined)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('moves the paid date to the day that was picked', async () => {
    const { onToggle, sheet } = await openJune([PAID_JUNE])

    fireEvent.change(within(sheet).getByLabelText('Statement paid on'), {
      target: { value: '2026-06-18' },
    })

    await waitFor(() => expect(onToggle).toHaveBeenCalledWith(2, '2026-06', true, '2026-06-18'))
  })

  it('locks the month and the sheet until the save comes back', async () => {
    let finish!: () => void
    const onToggle = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    )
    const { user, sheet } = await openJune([], onToggle)
    const markPaid = within(sheet).getByRole('button', { name: 'Mark as paid' })
    const month = screen.getByRole('button', { name: /^June 2026/ })

    await user.click(markPaid)
    expect(markPaid).toBeDisabled()
    expect(month).toBeDisabled()

    finish()
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(month).toBeEnabled()
  })

  it('closes without saving anything', async () => {
    const { user, onToggle, sheet } = await openJune()

    await user.click(within(sheet).getByRole('button', { name: 'Close' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(onToggle).not.toHaveBeenCalled()
  })

  it('offers no sheet for a month with nothing to settle', () => {
    render(<StatementToggles model={modelWith()} onToggle={vi.fn()} />)

    expect(screen.getByText('Nothing to settle')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^May 2026/ })).not.toBeInTheDocument()
  })

  it('draws every month straight on the section, with no box of its own', () => {
    render(<StatementToggles model={modelWith()} onToggle={vi.fn()} />)

    const due = screen.getByRole('button', { name: /^June 2026/ }).closest(`.${rowStyles.item}`)
    const nothing = screen.getByText('Nothing to settle').closest(`.${rowStyles.item}`)
    expect(due).toHaveClass(rowStyles.plain!)
    expect(nothing).toHaveClass(rowStyles.plain!)
  })

  it("breaks a card's name that is one word wider than the card, rather than running it off the edge", () => {
    const css = readFileSync(resolve(process.cwd(), 'src/ui/components/StatementToggles.module.css'), 'utf8')

    expect(css.match(/\.accountName \{([^}]*)\}/)?.[1]).toMatch(/overflow-wrap:\s*break-word;/)
  })

  describe('months told apart without boxes', () => {
    const read = (file: string) => readFileSync(resolve(process.cwd(), `src/ui/components/${file}`), 'utf8')
    const block = (
      css: string,
      selector: string,
    ) => css.match(new RegExp(`(?:^|\\n)${selector.replace(/[.+]/g, '\\$&')} \\{([^}]*)\\}`))?.[1] ?? ''
    const toggles = read('StatementToggles.module.css')
    const row = read('StatementSummaryRow.module.css')

    it('runs the months of a card on with no gap, a hairline between each two', () => {
      expect(block(toggles, '.months')).not.toMatch(/gap/)
      expect(block(row, '.plain + .plain')).toMatch(/border-top:\s*1px solid var\(--color-border\);/)
    })

    it("sets each card apart by a gap, with the card's name over its months the size of a month's name", () => {
      expect(block(toggles, '.wrap')).toMatch(/gap:\s*1rem;/)
      const size = (
        css: string,
        selector: string,
      ) => block(css, selector).match(/font-size:\s*([^;]+);/)?.[1]
      expect(size(toggles, '.accountName')).toBe(size(row, '.title'))
    })
  })
})

describe('StatementToggles — the sheet while it leaves', () => {
  beforeEach(() => {
    vi.setSystemTime(new Date(2026, 5, 20, 12))
    vi.useFakeTimers()
    setMotionDisabledForTests(false)
  })
  afterEach(() => {
    vi.useRealTimers()
    setMotionDisabledForTests(true)
  })

  it('keeps showing what the sheet said when it closed, even if the statement changes underneath it', async () => {
    const onToggle = vi.fn().mockResolvedValue(undefined)
    const { rerender } = render(<StatementToggles model={modelWith([PAID_JUNE])} onToggle={onToggle} />)

    fireEvent.click(screen.getByRole('button', { name: /^June 2026/ }))
    let sheet = screen.getByRole('dialog', { name: 'Iberia Icon statement' })
    expect(within(sheet).getByRole('button', { name: 'Mark as due' })).toBeInTheDocument()

    fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }))

    // An unrelated change (a background refresh, say) lands while the sheet is mid-exit.
    // Read live, "Mark as due" would flip to "Mark as paid" here, mid-fade, instead of
    // staying as it was.
    rerender(<StatementToggles model={modelWith([])} onToggle={onToggle} />)
    sheet = screen.getByRole('dialog', { name: 'Iberia Icon statement' })
    expect(within(sheet).getByRole('button', { name: 'Mark as due' })).toBeInTheDocument()

    await act(() => vi.advanceTimersByTimeAsync(EXIT_MS.sheet))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('keeps saying "Mark as paid" while it leaves after marking the statement paid', async () => {
    const onToggle = vi.fn().mockResolvedValue(undefined)
    const { rerender } = render(<StatementToggles model={modelWith([])} onToggle={onToggle} />)

    fireEvent.click(screen.getByRole('button', { name: /^June 2026/ }))
    const sheet = screen.getByRole('dialog', { name: 'Iberia Icon statement' })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Mark as paid' }))
    // Lets the save resolve, which is what closes the sheet.
    await act(() => vi.advanceTimersByTimeAsync(0))

    // The save has landed and the sheet is leaving. It must not flip to "Mark as due".
    rerender(<StatementToggles model={modelWith([PAID_JUNE])} onToggle={onToggle} />)
    const leaving = screen.getByRole('dialog', { name: 'Iberia Icon statement' })
    expect(within(leaving).getByRole('button', { name: 'Mark as paid' })).toBeInTheDocument()
    expect(within(leaving).queryByRole('button', { name: 'Mark as due' })).not.toBeInTheDocument()

    await act(() => vi.advanceTimersByTimeAsync(EXIT_MS.sheet))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})

describe('StatementToggles — a credit month between two ordinary ones', () => {
  /** May and July owe money; June's refunds (480 €) are larger than its spending (189,50 €). */
  function creditModel(): ExpenseModel {
    const card = (
      id: number,
      budgetMonth: string,
      amountCents: number,
      type: 'expense' | 'refund' = 'expense',
    ) => makeTransaction({ id, accountId: 2, date: `${budgetMonth}-10`, budgetMonth, amountCents, type })
    const dataset = makeDataset({
      accounts: ACCOUNTS,
      transactions: [
        card(1, '2026-05', 12_000),
        card(2, '2026-06', 18_950),
        card(3, '2026-06', 48_000, 'refund'),
        card(4, '2026-07', 8_000),
      ],
      accountStatements: [{ accountId: 2, yearMonth: '2026-05', paid: true, paidOn: '2026-06-02' }],
    })
    return {
      dataset,
      lookup: buildLookup(dataset),
      descriptionIndex: { search: () => [], resolve: () => undefined },
      months: ['2026-05', '2026-06', '2026-07'],
    }
  }

  it('reads the credit as Nothing to pay, never Due, and leaves the months either side as they were', () => {
    vi.setSystemTime(new Date(2026, 6, 20, 12))
    render(<StatementToggles model={creditModel()} onToggle={vi.fn()} />)

    expect(screen.getByRole('button', { name: /^July 2026.*Due/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^May 2026.*Paid · 2 Jun/ })).toBeInTheDocument()
    const june = screen.getByRole('button', { name: /^June 2026/ })
    expect(within(june).getByText('Nothing to pay')).toBeInTheDocument()
    expect(within(june).getByText(/^Credit/)).toHaveTextContent(/^Credit 290,50\s€$/)
    expect(june).not.toHaveTextContent(/−|Due/)
  })

  it('settles the credit from its sheet with the same mark a payment makes, and undoes it', async () => {
    vi.setSystemTime(new Date(2026, 6, 20, 12))
    const onToggle = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<StatementToggles model={creditModel()} onToggle={onToggle} />)

    await user.click(screen.getByRole('button', { name: /^June 2026/ }))
    const sheet = screen.getByRole('dialog', { name: 'Iberia Icon statement' })
    expect(within(sheet).getByLabelText('Statement settled on')).toBeInTheDocument()
    await user.click(within(sheet).getByRole('button', { name: 'Mark as settled' }))

    expect(onToggle).toHaveBeenCalledWith(2, '2026-06', true, '2026-07-20')
  })

  it('reads a settled credit as Settled with its day, where a paid month reads Paid', () => {
    vi.setSystemTime(new Date(2026, 6, 20, 12))
    const model = creditModel()
    model.dataset.accountStatements.push({ accountId: 2, yearMonth: '2026-06', paid: true, paidOn: '2026-07-03' })
    render(<StatementToggles model={model} onToggle={vi.fn()} />)

    expect(screen.getByRole('button', { name: /^June 2026.*Settled · 3 Jul.*Credit 290,50/ })).toBeInTheDocument()
  })
})

describe('StatementToggles — an archived card', () => {
  const OLD: Account = { id: 5, name: 'Old Card', kind: 'credit', settlement: 'deferred', active: false }
  /** Old Card, archived: May paid, June still due, July at 0,00 and August a credit left unsettled. */
  function archivedModel(statements: AccountStatement[] = []): ExpenseModel {
    const card = (
      id: number,
      budgetMonth: string,
      amountCents: number,
      type: 'expense' | 'refund' = 'expense',
    ) => makeTransaction({ id, accountId: 5, date: `${budgetMonth}-10`, budgetMonth, amountCents, type })
    const dataset = makeDataset({
      accounts: [...ACCOUNTS, OLD],
      transactions: [
        card(1, '2026-05', 4_000),
        card(2, '2026-06', 7_500),
        card(3, '2026-07', 2_000),
        card(4, '2026-07', 2_000, 'refund'),
        card(5, '2026-08', 1_000),
        card(6, '2026-08', 5_000, 'refund'),
      ],
      accountStatements: [{ accountId: 5, yearMonth: '2026-05', paid: true, paidOn: '2026-06-02' }, ...statements],
    })
    return {
      dataset,
      lookup: buildLookup(dataset),
      descriptionIndex: { search: () => [], resolve: () => undefined },
      months: ['2026-05', '2026-06', '2026-07', '2026-08'],
    }
  }
  const oldCard = () => screen.getByText('Old Card').closest(`.${styles.account}`) as HTMLElement

  it('lists it, marked as archived, for just the months still to pay or to settle', () => {
    render(<StatementToggles model={archivedModel()} onToggle={vi.fn()} />)

    expect(within(oldCard()).getByText('· Archived')).toBeInTheDocument()
    expect(
      within(oldCard())
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual([expect.stringMatching(/^August 2026Nothing to payCredit 40,00/), expect.stringMatching(/^June 2026Due/)])
  })

  it('offers the same sheet and mark for an open month', async () => {
    vi.setSystemTime(new Date(2026, 8, 20, 12))
    const onToggle = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<StatementToggles model={archivedModel()} onToggle={onToggle} />)

    await user.click(within(oldCard()).getByRole('button', { name: /^June 2026/ }))
    await user.click(
      within(screen.getByRole('dialog', { name: 'Old Card statement' })).getByRole('button', { name: 'Mark as paid' }),
    )

    expect(onToggle).toHaveBeenCalledWith(5, '2026-06', true, '2026-09-20')
  })

  it('drops out once nothing of it is open', () => {
    const marked = (yearMonth: string): AccountStatement => ({
      accountId: 5,
      yearMonth,
      paid: true,
      paidOn: '2026-09-01',
    })
    render(<StatementToggles model={archivedModel([marked('2026-06'), marked('2026-08')])} onToggle={vi.fn()} />)

    expect(screen.queryByText('Old Card')).not.toBeInTheDocument()
    expect(screen.getByText('Iberia Icon')).toBeInTheDocument()
  })
})
