import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { ApiError } from '#src/data/apiClient.ts'
import type { NewInstallmentPlan, NewTransaction } from '#src/data/dataSource.ts'
import type { Transaction } from '#src/types.ts'
import { makeTransaction } from '#src/testing/factories.ts'
import { makeActions } from '#src/testing/makeActions.ts'
import { makeReviewModel } from '#src/testing/reviewKit.ts'
import type { TransactionSeed } from '../actions'
import { MoneyFormatProvider } from '../hooks/MoneyFormatProvider'
import { buildExpenseModel } from '../buildExpenseModel'
import { TransactionModal } from './TransactionModal'

// The card question is a lazy chunk; nothing here has a card to ask about.
vi.mock('../capture/CardQuestion', () => ({ default: () => null }))
vi.mock('#src/data/recommendationDecisionsApi.ts', () => ({
  dismissRecommendation: vi.fn(),
  linkRecommendation: vi.fn(),
}))
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn()
})

const lost = () => new TypeError('Failed to fetch')

/** The add sheet over a server whose answers the test gives one by one, in its own time. */
function open(
  seed?: TransactionSeed,
  editing: Transaction | null = null,
) {
  const waiting: ((end: unknown) => void)[] = []
  const answer = () =>
    new Promise<never>((resolve, reject) =>
      waiting.push((end) => (end instanceof Error ? reject(end) : resolve(end as never))),
    )
  const actions = makeActions({
    createTransaction: vi.fn(answer),
    createTransactions: vi.fn(answer),
    createInstallmentPlan: vi.fn(answer),
    submitRecommendation: vi.fn(answer),
    updateTransaction: vi.fn(answer),
    addPlanToTransaction: vi.fn(answer),
  })
  const onClose = vi.fn()
  const sheetOver = (model = makeReviewModel()) => (
    <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
      <TransactionModal model={model} actions={actions} editing={editing} seed={seed} onClose={onClose} />
    </MoneyFormatProvider>
  )
  const { container, rerender } = render(sheetOver())
  const form = within(container.querySelector('form')!)
  const button = (name: string | RegExp) => screen.getByRole('button', { name })
  return {
    actions,
    onClose,
    form,
    button,
    press: (name: string | RegExp) => fireEvent.click(button(name)),
    type: (
      label: RegExp,
      value: string,
    ) => fireEvent.change(form.getByLabelText(label), { target: { value } }),
    /** The page has read the ledger again, and these are its payments. */
    read: (transactions: Transaction[]) =>
      rerender(sheetOver(buildExpenseModel({ ...makeReviewModel().dataset, transactions }))),
    /** The next answer: an error is a refusal, or no answer at all. */
    reply: async (end: unknown) => {
      await waitFor(() => expect(waiting).not.toHaveLength(0))
      await act(async () => {
        waiting.shift()!(end)
        await Promise.resolve()
      })
    },
    off: (label: RegExp) => form.getByLabelText(label).closest('[inert]') !== null,
    amount: () => form.getByLabelText<HTMLInputElement>(/amount/i).value,
  }
}
type Sheet = ReturnType<typeof open>

function fill(sheet: Sheet) {
  sheet.type(/amount/i, '100')
  sheet.type(/^description$/i, 'Sofa')
}
function choosePlan(
  sheet: Sheet,
  total: string,
  now = /no plan/i,
) {
  sheet.press(now)
  sheet.press('New plan')
  fireEvent.change(screen.getByLabelText('Total installments'), { target: { value: total } })
  sheet.press('Back')
}
const payments = (sheet: Sheet) => vi.mocked(sheet.actions.createTransaction).mock.calls as [NewTransaction, string][]
const plans = (sheet: Sheet) =>
  vi.mocked(sheet.actions.createInstallmentPlan).mock.calls as [NewInstallmentPlan, string][]

const SAID = 'No answer from Keel. 100,00 € Sofa may already be saved. Trying again adds nothing twice.'

describe('from the press until the answer', () => {
  const captured: TransactionSeed = {
    recommendationId: 'a-payment',
    type: 'expense',
    amountCents: 10_000,
    description: 'Sofa',
    accountId: 1,
    categoryId: 1,
  }
  it.each<[string, () => Sheet, RegExp]>([
    [
      'a payment',
      () => {
        const sheet = open()
        fill(sheet)
        return sheet
      },
      /^add transaction$/i,
    ],
    [
      'instalments',
      () => {
        const sheet = open()
        fill(sheet)
        choosePlan(sheet, '3')
        return sheet
      },
      /^add transaction$/i,
    ],
    ['a captured payment', () => open(captured), /^add transaction$/i],
    [
      'a change of a saved payment',
      () => open(undefined, makeTransaction({ id: 7, accountId: 1, categoryId: 1, description: 'Sofa' })),
      /^save/i,
    ],
  ])('%s takes no changes, and does again once it was refused', async (_, opened, save) => {
    const sheet = opened()
    expect(sheet.off(/amount/i)).toBe(false)
    sheet.press(save)
    expect(sheet.off(/amount/i)).toBe(true)
    expect(sheet.off(/^description$/i)).toBe(true)
    await sheet.reply(new ApiError('That month is full', 409))
    expect(await screen.findByText('That month is full')).toBeInTheDocument()
    expect(sheet.off(/amount/i)).toBe(false)
  })
})

describe('an add that got no answer', () => {
  it('shows what was sent, by its amount and name, with its fields off, and sends just that again', async () => {
    const sheet = open()
    fill(sheet)
    sheet.press('Add transaction')
    // A flag that was being made can still reach the form while it waits, and what changes then was not sent.
    sheet.type(/amount/i, '200')
    await sheet.reply(lost())
    expect(await screen.findByText(SAID)).toBeInTheDocument()
    expect(sheet.amount()).toBe('100')
    expect(sheet.form.getByLabelText(/amount/i).closest('[inert]')).not.toBeNull()
    expect(sheet.form.getByLabelText(/^description$/i).closest('[inert]')).not.toBeNull()
    expect(sheet.button('Try again').closest('[inert]')).toBeNull()
    // A field that is off cannot be changed; were one changed all the same, that is not what goes out.
    sheet.type(/amount/i, '300')
    sheet.press('Try again')
    await sheet.reply(makeTransaction({ id: 7 }))
    expect(sheet.onClose).toHaveBeenCalledTimes(1)
    const [first, second] = payments(sheet)
    expect(second).toEqual(first)
    expect(first![0].amountCents).toBe(10_000)
  })

  it('has its fields back, and another key, once the server has refused it', async () => {
    const sheet = open()
    fill(sheet)
    sheet.press('Add transaction')
    await sheet.reply(lost())
    sheet.press('Try again')
    await sheet.reply(new ApiError('That month is full', 409))
    expect(await screen.findByText('That month is full')).toBeInTheDocument()
    expect(sheet.form.getByLabelText(/amount/i).closest('[inert]')).toBeNull()
    sheet.type(/amount/i, '90')
    sheet.press('Add transaction')
    await sheet.reply(makeTransaction({ id: 7 }))
    const [lostOne, , changed] = payments(sheet)
    expect(changed![0].amountCents).toBe(9_000)
    expect(changed![1]).not.toBe(lostOne![1])
  })

  it('adds no plan that was chosen after the payment was sent', async () => {
    const sheet = open()
    fill(sheet)
    sheet.press('Add transaction')
    choosePlan(sheet, '3')
    await sheet.reply(lost())
    sheet.press('Try again')
    await sheet.reply(makeTransaction({ id: 7 }))
    expect(plans(sheet)).toHaveLength(0)
    expect(payments(sheet)[1]).toEqual(payments(sheet)[0])
  })

  it('finds the plan it saved, whatever was chosen or typed since', async () => {
    const sheet = open()
    fill(sheet)
    choosePlan(sheet, '3')
    sheet.press('Add transaction')
    await sheet.reply({ id: 9 })
    await waitFor(() => expect(payments(sheet)).toHaveLength(1))
    // The plan taken off, and the total doubled, while the payment is on its way.
    sheet.press(/of 3|\/3/)
    sheet.press('No plan')
    sheet.press('Back')
    sheet.type(/amount/i, '200')
    await sheet.reply(lost())
    sheet.press('Try again')
    await sheet.reply(makeTransaction({ id: 7 }))
    expect(plans(sheet)).toHaveLength(1)
    expect(payments(sheet)[1]).toEqual(payments(sheet)[0])
    expect(payments(sheet)[0]![0]).toMatchObject({ planId: 9, amountCents: 10_000 })
    expect(sheet.actions.updateInstallmentPlan).not.toHaveBeenCalled()
    expect(sheet.actions.deleteInstallmentPlan).not.toHaveBeenCalled()
  })

  it('sends a plan for a saved payment again as it was, whatever was typed since', async () => {
    const sofa = makeTransaction({ id: 7, accountId: 1, categoryId: 1, description: 'Sofa', amountCents: 10_000 })
    const sheet = open(undefined, sofa)
    choosePlan(sheet, '3')
    sheet.press(/^save/i)
    sheet.type(/amount/i, '200')
    await sheet.reply(lost())
    expect(await screen.findByText(/may already be saved/)).toBeInTheDocument()
    expect(sheet.off(/amount/i)).toBe(true)
    sheet.press('Try again')
    await sheet.reply({})
    expect(sheet.onClose).toHaveBeenCalledTimes(1)
    const [first, second] = vi.mocked(sheet.actions.addPlanToTransaction).mock.calls
    expect(second).toEqual(first)
    const asked = { payment: { amountCents: 10_000 }, plan: { totalCount: 3 }, seenPlanId: null }
    expect(first).toMatchObject([7, asked, expect.any(String)])
    expect(sheet.actions.createInstallmentPlan).not.toHaveBeenCalled()
    expect(sheet.actions.updateTransaction).not.toHaveBeenCalled()
  })

  const sofa = makeTransaction({ id: 7, accountId: 1, categoryId: 1, description: 'Sofa' })
  const sofaOn = (planId: number) => ({ ...sofa, planId, installmentIndex: 2 })
  it.each<[string, Transaction, Transaction[], [number | null, number | null], 'Remove' | 'No plan']>([
    ['it is on another by now', sofaOn(31), [sofaOn(40)], [31, 40], 'Remove'],
    ['it is on one by now, and was on none', sofa, [sofaOn(40)], [null, 40], 'Remove'],
    ['it is on none by now', sofaOn(31), [sofa], [31, null], 'No plan'],
    ['the page does not list it any more, as one on no plan', sofaOn(31), [], [31, null], 'No plan'],
    ['the page has not read again yet', sofaOn(31), [sofaOn(31)], [31, 31], 'Remove'],
  ])('says why a new plan was refused, and the form goes by what was read since: %s', async (...row) => {
    const [, shown, read, seen, wayOut] = row
    const sheet = open(undefined, shown)
    choosePlan(sheet, '5', /installment|no plan/i)
    sheet.press(/^save/i)
    await sheet.reply(new ApiError('The ledger changed', 409))
    expect(await screen.findByText('The ledger changed')).toBeInTheDocument()
    expect(sheet.off(/amount/i)).toBe(false)
    sheet.read(read)
    // A payment on a plan can be taken off it, and one on none can stay on none.
    sheet.press(/5/)
    expect(sheet.button(wayOut)).toBeInTheDocument()
    sheet.press('Back')
    sheet.press(/^save/i)
    await sheet.reply({})
    const asked = vi.mocked(sheet.actions.addPlanToTransaction).mock.calls.map(([, input]) => input.seenPlanId)
    expect(asked).toEqual(seen)
    expect(sheet.onClose).toHaveBeenCalledTimes(1)
  })

  const addsPlan = (sheet: Sheet) => choosePlan(sheet, '5', /installment/i)
  it.each<[string, (sheet: Sheet) => Promise<void>]>([
    ['nothing was sent', (sheet) => Promise.resolve(addsPlan(sheet))],
    [
      'the new plan was refused for another reason',
      async (sheet) => {
        addsPlan(sheet)
        sheet.press(/^save/i)
        await sheet.reply(new ApiError('Invalid category', 400))
      },
    ],
    [
      'an edit with no new plan was refused, as for a full month',
      async (sheet) => {
        sheet.type(/amount/i, '200')
        sheet.press(/^save/i)
        await sheet.reply(new ApiError('This month is full', 409))
        addsPlan(sheet)
      },
    ],
  ])('goes on saying which plan it was shown on when the page reads another and %s', async (_what, before) => {
    const sheet = open(undefined, sofaOn(31))
    await before(sheet)
    sheet.read([sofaOn(40)])
    sheet.press(/^save/i)
    await sheet.reply(new ApiError('The ledger changed', 409))
    expect(vi.mocked(sheet.actions.addPlanToTransaction).mock.calls.at(-1)![1]).toMatchObject({ seenPlanId: 31 })
  })

  it('goes back to the fields from the step that sets up a plan, where what happened is said', async () => {
    const sheet = open()
    fill(sheet)
    sheet.press('Add transaction')
    sheet.press(/no plan/i)
    await sheet.reply(lost())
    expect(await screen.findByText(SAID)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull()
  })
})

describe('leaving an add that got no answer, or has none yet', () => {
  it.each([
    ['has none yet', false],
    ['got none', true],
  ])('one that %s asks, and says that it may be saved and where to look', async (_, lostIt) => {
    const sheet = open()
    fill(sheet)
    sheet.press('Add transaction')
    if (lostIt) await sheet.reply(lost())
    sheet.press(lostIt ? 'Leave' : 'Close')
    const asked = within(screen.getByRole('alertdialog'))
    expect(asked.getByText('Leave without an answer?')).toBeInTheDocument()
    expect(
      asked.getByText(
        '100,00 € Sofa may already be saved. Look in Transactions first, so that nothing is added twice.',
      ),
    ).toBeInTheDocument()
    fireEvent.click(asked.getByRole('button', { name: 'Stay' }))
    expect(sheet.onClose).not.toHaveBeenCalled()
    sheet.press('Close')
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Leave' }))
    expect(sheet.onClose).toHaveBeenCalledTimes(1)
  })

  it('names the plan too, which can be saved when the payment is not', async () => {
    const sheet = open()
    fill(sheet)
    choosePlan(sheet, '3')
    sheet.press('Add transaction')
    await sheet.reply({ id: 9 })
    await sheet.reply(lost())
    sheet.press('Leave')
    expect(
      within(screen.getByRole('alertdialog')).getByText(
        '100,00 € Sofa and its installment plan may already be saved. Look in Transactions first, so that nothing is added twice.',
      ),
    ).toBeInTheDocument()
  })

  it('offers no other form meanwhile', async () => {
    const sheet = open()
    fill(sheet)
    sheet.press('Add transaction')
    await sheet.reply(lost())
    expect(screen.queryByRole('button', { name: 'Add multiple' })).toBeNull()
  })
})

it('several at once are sent again as they were, and named by the first', async () => {
  const sheet = open()
  sheet.press('Add multiple')
  const rows = () => ({ amounts: screen.getAllByLabelText('Amount'), names: screen.getAllByLabelText('Description') })
  const put = (
    el: HTMLElement,
    value: string,
  ) => fireEvent.change(el, { target: { value } })
  const visible = (els: HTMLElement[]) => els.filter((el) => !el.closest('form'))
  sheet.press('Add transaction')
  put(visible(rows().amounts)[0]!, '5')
  put(visible(rows().names)[0]!, 'Snack')
  put(visible(rows().amounts)[1]!, '6')
  put(visible(rows().names)[1]!, 'Bread')
  sheet.press('Add 2 transactions')
  expect(visible(rows().amounts)[0]!.closest('[inert]')).not.toBeNull()
  await sheet.reply(lost())
  expect(
    await screen.findByText(
      'No answer from Keel. 5,00 € Snack and 1 more may already be saved. Trying again adds nothing twice.',
    ),
  ).toBeInTheDocument()
  expect(visible(rows().amounts)[0]!.closest('[inert]')).not.toBeNull()
  expect(screen.queryByRole('button', { name: 'Back' })).toBeNull()
  put(visible(rows().amounts)[0]!, '50')
  sheet.press('Try again')
  await sheet.reply([])
  const [first, second] = vi.mocked(sheet.actions.createTransactions).mock.calls
  expect(second).toEqual(first)
  expect(sheet.onClose).toHaveBeenCalledTimes(1)
})

it('a captured payment that was sent before opens as it was sent, and only that can be sent', async () => {
  const sent: NewTransaction = {
    date: '2026-11-10',
    budgetMonth: '2026-11',
    description: 'Cafe Example',
    accountId: 1,
    categoryId: 1,
    type: 'expense',
    amountCents: 1_250,
    cancelled: false,
  }
  const sheet = open({ recommendationId: 'a-payment', amountCents: 999, description: 'Else', sent })
  expect(sheet.amount()).toBe('12,50')
  expect(sheet.form.getByLabelText(/^description$/i)).toHaveValue('Cafe Example')
  expect(screen.getByText(/12,50 € Cafe Example may already be saved/)).toBeInTheDocument()
  // Nothing was typed here, and leaving it asks all the same.
  sheet.press('Close')
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Stay' }))
  expect(sheet.onClose).not.toHaveBeenCalled()
  sheet.press('Try again')
  await sheet.reply(makeTransaction({ id: 7 }))
  const [id, input] = vi.mocked(sheet.actions.submitRecommendation!).mock.calls[0]!
  expect(id).toBe('a-payment')
  expect(input).toBe(sent)
})
