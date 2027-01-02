/** What a person is asked before a payment goes, or leaves its plan, when that takes the plan too. */
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { makeDataset, makeTransaction } from '#src/testing/factories.ts'
import type { Account, InstallmentPlan, Transaction } from '#src/types.ts'
import { buildLookup } from '../format'
import { MoneyFormatProvider } from '../hooks/MoneyFormatProvider'
import { BatchDeleteConfirm } from '../tabs/BatchDeleteConfirm'
import { DeleteTransactionConfirm } from './DeleteTransactionConfirm'
import { InstallmentStep } from './InstallmentStep'
import type { InstallmentDraft } from './installmentIntent'

const CARD: Account = { id: 1, name: 'Card', kind: 'credit', settlement: 'deferred', active: true }
const BANK: Account = { id: 2, name: 'Bank', kind: 'debit', settlement: 'immediate', active: true }
const planOn = (
  account: Account,
  id: number,
): InstallmentPlan => ({
  id,
  description: 'Sofa',
  totalCount: 3,
  amountCents: 3_333,
  accountId: account.id,
  categoryId: 1,
  type: 'expense',
  anchorBudgetMonth: '2026-05',
  startInstallmentIndex: 1,
  active: true,
})
const [ON_CARD, ON_BANK, ALSO_ON_CARD] = [planOn(CARD, 7), planOn(BANK, 8), planOn(CARD, 9)]
const payment = (
  id: number,
  plan: InstallmentPlan,
  over: Partial<Transaction> = {},
) => makeTransaction({ id, description: 'Sofa', accountId: 1, planId: plan.id, installmentIndex: id, ...over })
const COFFEE = makeTransaction({ id: 1, description: 'Coffee', accountId: 1 })
const pageWith = (transactions: Transaction[]) => {
  const dataset = makeDataset({
    accounts: [CARD, BANK],
    installmentPlans: [ON_CARD, ON_BANK, ALSO_ON_CARD],
    transactions,
  })
  return { dataset, lookup: buildLookup(dataset) }
}

/** The form's step about plans, for `editing`, with this chosen. */
const step = (
  page: ReturnType<typeof pageWith>,
  editing: Transaction,
  draft: Partial<InstallmentDraft>,
) =>
  render(
    <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
      <InstallmentStep
        model={{ ...page, descriptionIndex: { search: () => [], resolve: () => undefined }, months: [] }}
        editing={editing}
        draft={{ mode: 'none', totalCount: '', installmentIndex: '', planId: null, ...draft }}
        set={vi.fn()}
        amountCents={3_333}
        budgetMonth="2026-05"
      />
    </MoneyFormatProvider>,
  )

const ALONE = '"Sofa" will be removed permanently.'
const WITH_PLAN = '"Sofa" and its plan will be removed permanently.'
const OFF = 'This payment will be removed from its plan.'
const OFF_WITH_PLAN = 'This payment will be removed from its plan, and the plan will be deleted.'

describe.each<[string, Transaction[], string, string, string[]]>([
  ['the only payment of a card plan', [payment(1, ON_CARD)], WITH_PLAN, OFF_WITH_PLAN, [OFF_WITH_PLAN]],
  ['one of two of a card plan', [payment(1, ON_CARD), payment(2, ON_CARD)], ALONE, OFF, []],
  [
    'one of two of a card plan, the other cancelled',
    [payment(1, ON_CARD), payment(2, ON_CARD, { cancelled: true })],
    WITH_PLAN,
    OFF_WITH_PLAN,
    [OFF_WITH_PLAN],
  ],
  [
    'one of two of a debit plan, the other cancelled',
    [payment(1, ON_BANK), payment(2, ON_BANK, { cancelled: true })],
    ALONE,
    OFF,
    [],
  ],
  ['the only payment of a debit plan', [payment(1, ON_BANK)], ALONE, OFF, []],
])('for %s', (_what, transactions, deleting, removing, moving) => {
  const { dataset, lookup } = pageWith(transactions)

  it('the question before Delete says what goes, and goes on saying it once it is deleted', () => {
    const question = (shown: typeof lookup) => (
      <DeleteTransactionConfirm txn={transactions[0]!} lookup={shown} onConfirm={vi.fn()} onCancel={vi.fn()} />
    )
    const { rerender } = render(question(lookup))
    expect(screen.getByText(deleting)).toBeInTheDocument()
    rerender(question(pageWith([]).lookup))
    expect(screen.getByText(deleting)).toBeInTheDocument()
  })

  it('Remove says what goes', () => {
    step({ dataset, lookup }, transactions[0]!, { mode: 'unlink' })
    expect(screen.getByText(removing)).toBeInTheDocument()
  })

  it.each<[string, Partial<InstallmentDraft>, string[]]>([
    ['New plan', { mode: 'new' }, moving],
    ['another plan', { mode: 'existing', planId: ALSO_ON_CARD.id }, moving],
    ['the plan it is on', { mode: 'existing', planId: transactions[0]!.planId! }, []],
    ['nothing yet', { mode: 'none' }, []],
  ])('choosing %s says it when the plan goes', (_choice, draft, words) => {
    step({ dataset, lookup }, transactions[0]!, draft)
    expect(screen.queryAllByText(/removed from its plan/).map((note) => note.textContent)).toEqual(words)
  })
})

it.each<InstallmentDraft['mode']>(['none', 'new', 'existing'])(
  'says nothing of leaving a plan for a payment on none (%s)',
  (mode) => {
    step(pageWith([COFFEE]), COFFEE, { mode, planId: ON_CARD.id })
    expect(screen.queryByText(/removed from its plan/)).toBeNull()
  },
)

it('the question before Delete says nothing of a plan for a payment on none', () => {
  const { lookup } = pageWith([COFFEE])
  render(<DeleteTransactionConfirm txn={COFFEE} lookup={lookup} onConfirm={vi.fn()} onCancel={vi.fn()} />)
  expect(screen.getByText('"Coffee" will be removed permanently.')).toBeInTheDocument()
})

it.each<[string, Transaction[], number[], number]>([
  ['no payment of a plan', [COFFEE], [1], 0],
  ['the only one', [payment(1, ON_CARD)], [1], 1],
  ['one of two', [payment(1, ON_CARD), payment(2, ON_CARD)], [1], 0],
  ['one of two, the other cancelled', [payment(1, ON_CARD), payment(2, ON_CARD, { cancelled: true })], [1], 1],
  ['the cancelled one of two', [payment(1, ON_CARD), payment(2, ON_CARD, { cancelled: true })], [2], 0],
  ['both of two', [payment(1, ON_CARD), payment(2, ON_CARD)], [1, 2], 1],
  ['the only ones of two plans', [payment(1, ON_CARD), payment(2, ALSO_ON_CARD)], [1, 2], 2],
  ['the only ones of a card and of a debit plan', [payment(1, ON_CARD), payment(2, ON_BANK)], [1, 2], 1],
])('counts the plans that go with a selection: %s', (_what, transactions, ids, plans) => {
  expect(pageWith(transactions).lookup.plansEmptiedBy(ids)).toBe(plans)
})

it.each([
  [1, 0, '1 transaction will be removed permanently.'],
  [1, 1, '1 transaction and 1 plan will be removed permanently.'],
  [3, 1, '3 transactions and 1 plan will be removed permanently.'],
  [3, 2, '3 transactions and 2 plans will be removed permanently.'],
])('the question before %i are deleted with %i plans', (count, planCount, words) => {
  render(<BatchDeleteConfirm count={count} planCount={planCount} onConfirm={vi.fn()} onCancel={vi.fn()} />)
  expect(screen.getByText(words)).toBeInTheDocument()
})
