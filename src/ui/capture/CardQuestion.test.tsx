import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as api from '#src/data/captureCardsApi.ts'
import type { Account } from '#src/types.ts'
import type { SeedCard } from '../actions'
import CardQuestion from './CardQuestion'
import { otherCardsOf } from './cardLinks'

vi.mock('#src/data/captureCardsApi.ts', async (original) => ({
  ...(await original<typeof api>()),
  fetchCardLinks: vi.fn(),
}))
afterEach(() => vi.resetAllMocks())

const accounts: Account[] = [
  { id: 1, name: 'Main Debit', kind: 'debit', settlement: 'immediate', active: true },
  { id: 2, name: 'Travel Credit', kind: 'credit', settlement: 'deferred', active: true },
  { id: 3, name: 'Closed', kind: 'debit', settlement: 'immediate', active: false },
]
const seedCard = (): SeedCard => ({
  source: 'iberia',
  digits: '4821',
  answer: { accountId: null, remember: true },
  unanswered: 'Choose the account first',
  remember: vi.fn(),
})
const links = (cards: api.CardLink[]) => vi.mocked(api.fetchCardLinks).mockResolvedValue({ cards, waiting: [] })

describe('the question about a card', () => {
  it('asks which account the card is, with nothing chosen, the open accounts and remembering on', () => {
    links([])
    render(<CardQuestion card={seedCard()} accounts={accounts} onPick={vi.fn()} />)

    expect(screen.getByText('Which account is the number ending 4821?')).toBeInTheDocument()
    const select = screen.getByLabelText('Account for the number ending 4821')
    expect(select).toHaveValue('')
    expect([...(select as HTMLSelectElement).options].map((o) => o.text)).toEqual([
      'Pick an account',
      'Main Debit',
      'Travel Credit',
    ])
    expect(screen.getByRole('checkbox', { name: 'Remember this number' })).toBeChecked()
  })

  it('moves the form to the account picked and records the answer for the save', () => {
    links([])
    const card = seedCard()
    const onPick = vi.fn()
    render(<CardQuestion card={card} accounts={accounts} onPick={onPick} />)

    fireEvent.change(screen.getByLabelText('Account for the number ending 4821'), { target: { value: '2' } })

    expect(onPick).toHaveBeenCalledWith(2)
    expect(card.answer).toEqual({ accountId: 2, remember: true })
  })

  it('does not move the form when the choice is cleared', () => {
    links([])
    const card = seedCard()
    const onPick = vi.fn()
    render(<CardQuestion card={card} accounts={accounts} onPick={onPick} />)
    const select = screen.getByLabelText('Account for the number ending 4821')
    fireEvent.change(select, { target: { value: '1' } })
    onPick.mockClear()

    fireEvent.change(select, { target: { value: '' } })

    expect(onPick).not.toHaveBeenCalled()
    expect(card.answer.accountId).toBeNull()
  })

  it('lets the person not remember it', () => {
    links([])
    const card = seedCard()
    render(<CardQuestion card={card} accounts={accounts} onPick={vi.fn()} />)

    fireEvent.click(screen.getByRole('checkbox', { name: 'Remember this number' }))

    expect(card.answer.remember).toBe(false)
  })

  const pick = (id: number | '') =>
    fireEvent.change(screen.getByLabelText('Account for the number ending 4821'), { target: { value: String(id) } })
  const optionTexts = () =>
    [...screen.getByLabelText<HTMLSelectElement>('Account for the number ending 4821').options].map((o) => o.text)
  const linked = (
    digits: string,
    accountId: number,
    digitsKind: api.CardLink['digitsKind'] = 'card',
  ): api.CardLink => ({ source: 'iberia', digitsKind, digits, accountId })
  const shown = async (cards: api.CardLink[]) => {
    links(cards)
    render(<CardQuestion card={seedCard()} accounts={accounts} onPick={vi.fn()} />)
    await act(async () => {})
  }

  it('says nothing about an account with no other numbers', async () => {
    await shown([])
    pick(1)

    expect(optionTexts()).toEqual(['Pick an account', 'Main Debit', 'Travel Credit'])
    expect(screen.queryByText(/This makes/)).not.toBeInTheDocument()
  })

  it.each(['card', 'account'] as const)(
    'names one other number linked as %s without saying which it is',
    async (kind) => {
      await shown([linked('1234', 1, kind)])
      pick(1)

      expect(optionTexts()).toContain('Main Debit (also ****1234)')
      expect(
        screen.getByText(
          'This makes both ****4821 and ****1234 point to Main Debit. You can remove either in Settings at any time.',
        ),
      ).toBeInTheDocument()
    },
  )

  it.each([
    [['1234', '5555'], '****1234 and ****5555'],
    [['1234', '5555', '9999'], '****1234, ****5555 and ****9999'],
  ])('lists every other number, a card and an account together: %s', async (digits, listed) => {
    await shown(digits.map((d, i) => linked(d, 1, i === 0 ? 'account' : 'card')))
    pick(1)

    expect(optionTexts()).toContain(`Main Debit (also ${digits.map((d) => `****${d}`).join(', ')})`)
    expect(
      screen.getByText(
        `This makes ****4821 point to Main Debit too, along with ${listed}. You can remove any of them in Settings at any time.`,
      ),
    ).toBeInTheDocument()
  })

  it('leaves the number asked about out of the account it is already linked to, and can move it', async () => {
    await shown([linked('4821', 2), linked('1234', 1)])

    expect(optionTexts()).toEqual(['Pick an account', 'Main Debit (also ****1234)', 'Travel Credit'])
    pick(2)
    expect(screen.queryByText(/This makes/)).not.toBeInTheDocument()
    pick(1)
    expect(screen.getByText(/This makes both \*{4}4821 and \*{4}1234 point to Main Debit/)).toBeInTheDocument()
  })

  it('follows the account picked after ticking, and goes when nothing is picked', async () => {
    await shown([linked('1234', 1), linked('5555', 2)])
    pick(1)
    pick(2)

    expect(screen.getByText(/both \*{4}4821 and \*{4}5555 point to Travel Credit/)).toBeInTheDocument()
    expect(screen.queryByText(/point to Main Debit/)).not.toBeInTheDocument()
    pick('')
    expect(screen.queryByText(/This makes/)).not.toBeInTheDocument()
  })

  it('has no note while the number is not to be remembered', async () => {
    await shown([linked('1234', 1)])
    pick(1)

    fireEvent.click(screen.getByRole('checkbox', { name: 'Remember this number' }))
    expect(screen.queryByText(/This makes/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Remember this number' }))
    expect(screen.getByText(/This makes both/)).toBeInTheDocument()
  })

  it('works without the hint when the links cannot be read', async () => {
    vi.mocked(api.fetchCardLinks).mockRejectedValue(new Error('offline'))
    render(<CardQuestion card={seedCard()} accounts={accounts} onPick={vi.fn()} />)

    expect(await screen.findByRole('option', { name: 'Main Debit' })).toBeInTheDocument()
  })
})

describe('the question asked for by a save', () => {
  it('shows its message beside the question and moves the cursor into it, and the message goes when an account is picked', () => {
    links([])
    const card = seedCard()
    render(<CardQuestion card={card} accounts={accounts} onPick={vi.fn()} />)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    act(() => void card.ask!())

    expect(screen.getByRole('alert')).toHaveTextContent('Choose the account first')
    expect(card.ask!()).toBe(true)
    expect(screen.getByLabelText('Account for the number ending 4821')).toHaveFocus()
    fireEvent.change(screen.getByLabelText('Account for the number ending 4821'), { target: { value: '1' } })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('the question going away', () => {
  it('takes its ask with it, so a save made while it is not on screen is told by the form', () => {
    links([])
    const card = seedCard()
    const { unmount } = render(<CardQuestion card={card} accounts={accounts} onPick={vi.fn()} />)
    expect(card.ask).toBeTypeOf('function')

    unmount()

    expect(card.ask).toBeUndefined()
  })
})

describe('otherCardsOf', () => {
  const found: api.CardLink[] = [
    { source: 'iberia', digitsKind: 'card', digits: '1234', accountId: 1 },
    { source: 'iberia', digitsKind: 'card', digits: '4821', accountId: 1 },
    { source: 'santander', digitsKind: 'card', digits: '4821', accountId: 1 },
    { source: 'iberia', digitsKind: 'card', digits: '9999', accountId: 2 },
  ]

  it("lists the account's other cards, not this one, and counts the same digits from another bank app as another card", () => {
    expect(otherCardsOf(found, 1, { source: 'iberia', digits: '4821' })).toEqual(['1234', '4821'])
    expect(otherCardsOf(found, 2, { source: 'iberia', digits: '4821' })).toEqual(['9999'])
    expect(otherCardsOf(found, 3, { source: 'iberia', digits: '4821' })).toEqual([])
  })
})
