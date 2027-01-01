import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as api from '#src/data/captureCardsApi.ts'
import * as recs from '#src/data/recommendationsApi.ts'
import { makeReviewModel } from '#src/testing/reviewKit.ts'
import { setMotionDisabledForTests } from '../hooks/motion'
import { CaptureCardsSetting } from './CaptureCardsSetting'

vi.mock('#src/data/captureCardsApi.ts', async (original) => ({
  ...(await original<typeof api>()),
  fetchCardLinks: vi.fn(),
  unlinkCard: vi.fn(),
}))
vi.mock('#src/data/recommendationsApi.ts', async (original) => ({
  ...(await original<typeof recs>()),
  announceRecommendationsChanged: vi.fn(),
}))
afterEach(() => {
  vi.resetAllMocks()
  setMotionDisabledForTests(true)
})

const model = makeReviewModel()
const link = (over: Partial<api.CardLink> = {}): api.CardLink => ({
  source: 'iberia',
  digitsKind: 'card',
  digits: '4821',
  accountId: 1,
  ...over,
})
const read = (
  cards: api.CardLink[],
  waiting: api.WaitingCard[] = [],
) => vi.mocked(api.fetchCardLinks).mockResolvedValue({ cards, waiting })

describe('the linked numbers list', () => {
  it('says when no number is linked', async () => {
    read([])
    render(<CaptureCardsSetting model={model} />)

    expect(await screen.findByText('No numbers linked yet.')).toBeInTheDocument()
  })

  it('shows each number with its bank app and account, several to one account, as neither a card nor an account', async () => {
    read([
      link(),
      link({ digits: '1234' }),
      link({ source: 'santander', digitsKind: 'account', digits: '7777', accountId: 2 }),
    ])
    render(<CaptureCardsSetting model={model} />)

    expect(await screen.findByText('iberia ****4821')).toBeInTheDocument()
    expect(screen.getByText('iberia ****1234')).toBeInTheDocument()
    expect(screen.getByText('santander ****7777')).toBeInTheDocument()
    expect(screen.getAllByText('Main Debit')).toHaveLength(2)
    expect(screen.getByText('Travel Credit')).toBeInTheDocument()
  })

  it('says so when the account was deleted', async () => {
    read([link({ accountId: 99 })])
    render(<CaptureCardsSetting model={model} />)

    expect(await screen.findByText('An account that was deleted')).toBeInTheDocument()
  })

  it('counts the numbers waiting for an account, in the singular and the plural', async () => {
    read([], [{ source: 'iberia', digits: '5533', count: 1 }])
    const { unmount } = render(<CaptureCardsSetting model={model} />)
    expect(await screen.findByRole('status')).toHaveTextContent(
      '1 number is waiting for an account: iberia ****5533 (1 payment).',
    )
    unmount()

    read(
      [],
      [
        { source: 'iberia', digits: '5533', count: 3 },
        { source: 'santander', digits: '6644', count: 1 },
      ],
    )
    render(<CaptureCardsSetting model={model} />)
    expect(await screen.findByRole('status')).toHaveTextContent(
      '2 numbers are waiting for an account: iberia ****5533 (3 payments), santander ****6644 (1 payment).',
    )
  })

  it('removes a link, reads the list again and tells the review card', async () => {
    vi.mocked(api.fetchCardLinks)
      .mockResolvedValueOnce({ cards: [link()], waiting: [] })
      .mockResolvedValueOnce({ cards: [], waiting: [{ source: 'iberia', digits: '4821', count: 2 }] })
    vi.mocked(api.unlinkCard).mockResolvedValue(undefined)
    render(<CaptureCardsSetting model={model} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Remove iberia ****4821' }))
    expect(api.unlinkCard).not.toHaveBeenCalled()
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Remove' }))

    expect(await screen.findByText('No numbers linked yet.')).toBeInTheDocument()
    expect(api.unlinkCard).toHaveBeenCalledWith(link())
    expect(recs.announceRecommendationsChanged).toHaveBeenCalledOnce()
    expect(screen.getByRole('status')).toHaveTextContent('waiting')
  })

  it('asks first, says what removing does, and removes nothing when the person cancels', async () => {
    read([link()])
    render(<CaptureCardsSetting model={model} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Remove iberia ****4821' }))
    const sheet = screen.getByRole('alertdialog')
    expect(within(sheet).getByText(/payments that are waiting will need an account again/)).toBeInTheDocument()
    expect(within(sheet).getByText('Remove iberia ****4821?')).toBeInTheDocument()
    expect(within(sheet).getByText(/The number is linked again/)).toBeInTheDocument()
    fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(api.unlinkCard).not.toHaveBeenCalled()
  })

  it('holds the question for its way out, so a second tap on Cancel does not fall on the page', async () => {
    setMotionDisabledForTests(false)
    read([link()])
    render(<CaptureCardsSetting model={model} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Remove iberia ****4821' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.getByRole('alertdialog', { name: 'Remove iberia ****4821?' })).toHaveAttribute('inert')
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(api.unlinkCard).not.toHaveBeenCalled()
  })

  it('shows why a remove failed and keeps the link', async () => {
    read([link()])
    vi.mocked(api.unlinkCard).mockRejectedValue(new Error('Card link not found'))
    render(<CaptureCardsSetting model={model} />)

    fireEvent.click(await screen.findByRole('button', { name: /^Remove/ }))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Remove' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Card link not found')
    expect(screen.getByText('iberia ****4821')).toBeInTheDocument()
  })

  it('shows why the list could not be read, plainly when the failure is not an Error', async () => {
    vi.mocked(api.fetchCardLinks).mockRejectedValue('boom')
    render(<CaptureCardsSetting model={model} />)

    await waitFor(() => expect(within(document.body).getByRole('alert')).toHaveTextContent('Something went wrong'))
  })
})
