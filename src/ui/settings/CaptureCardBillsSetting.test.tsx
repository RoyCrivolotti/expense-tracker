import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as api from '#src/data/captureCardBillsApi.ts'
import { CaptureCardBillsSetting } from './CaptureCardBillsSetting'

vi.mock('#src/data/captureCardBillsApi.ts')
afterEach(() => vi.resetAllMocks())

const yes = (
  key: string,
  card: api.RememberedCardBill['card'],
): api.RememberedCardBill => ({
  key,
  answer: 'yes',
  card,
  updatedAt: '2027-03-06T09:00:00.000Z',
})
const no = (key: string): api.RememberedCardBill => ({
  key,
  answer: 'no',
  card: null,
  updatedAt: '2027-03-05T09:00:00.000Z',
})

const NIMBUS = { id: 4, name: 'Nimbus Rewards', active: true }
const ORBIT = { id: 9, name: 'Orbit Platinum', active: true }
const LONG = 'servicios de cobro recurrente internacionales para tarjetas de credito y debito del grupo'

describe('the card bills card', () => {
  it('is not there while nothing is remembered', async () => {
    vi.mocked(api.fetchCardBillAnswers).mockResolvedValue([])
    const { container } = render(<CaptureCardBillsSetting />)

    await waitFor(() => expect(api.fetchCardBillAnswers).toHaveBeenCalled())
    await Promise.resolve()
    expect(container).toBeEmptyDOMElement()
  })

  it('shows each yes with its card and each no, by sender, with a hint and a Forget each', async () => {
    vi.mocked(api.fetchCardBillAnswers).mockResolvedValue([
      yes('liquidacion mensual', NIMBUS),
      yes('orbit pagos', ORBIT),
      no('seguro ficticio'),
    ])
    render(<CaptureCardBillsSetting />)

    const rows = await screen.findAllByRole('listitem')
    expect(screen.getByText('Card bills')).toBeInTheDocument()
    expect(
      screen.getByText('Senders you told the app are, or are not, a card’s bill. Forget makes it ask again next time.'),
    ).toBeInTheDocument()
    expect(rows.map((r) => r.querySelector('p')?.textContent)).toEqual([
      'LIQUIDACION MENSUAL → Nimbus Rewards',
      'ORBIT PAGOS → Orbit Platinum',
      'SEGURO FICTICIO: not a card bill',
    ])
    expect(within(rows[2] as HTMLElement).getByRole('button')).toHaveAccessibleName('Forget SEGURO FICTICIO')
    expect(within(rows[0] as HTMLElement).getByRole('button')).toHaveTextContent('Forget')
  })

  it('says when a yes names a card archived since, or one deleted', async () => {
    vi.mocked(api.fetchCardBillAnswers).mockResolvedValue([
      yes('tienda antigua', { id: 2, name: 'Old Store Card', active: false }),
      yes('cobros perdidos', null),
    ])
    render(<CaptureCardBillsSetting />)

    const rows = await screen.findAllByRole('listitem')
    expect(rows.map((r) => r.querySelector('p')?.textContent)).toEqual([
      'TIENDA ANTIGUA → Old Store Card (archived)',
      'COBROS PERDIDOS → a deleted card',
    ])
  })

  it('shows a long sender whole', async () => {
    vi.mocked(api.fetchCardBillAnswers).mockResolvedValue([no(LONG)])
    render(<CaptureCardBillsSetting />)

    expect(await screen.findByText(LONG.toUpperCase())).toBeInTheDocument()
  })

  it('forgets an answer and reads the list again, hiding the card once it is empty', async () => {
    vi.mocked(api.fetchCardBillAnswers)
      .mockResolvedValueOnce([no('seguro ficticio')])
      .mockResolvedValueOnce([])
    vi.mocked(api.forgetCardBillAnswer).mockResolvedValue(undefined)
    render(<CaptureCardBillsSetting />)

    fireEvent.click(await screen.findByRole('button', { name: 'Forget SEGURO FICTICIO' }))

    expect(api.forgetCardBillAnswer).toHaveBeenCalledWith('seguro ficticio')
    await waitFor(() => expect(screen.queryByText('Card bills')).not.toBeInTheDocument())
    expect(api.fetchCardBillAnswers).toHaveBeenCalledTimes(2)
  })

  it('holds every Forget while one is on its way', async () => {
    vi.mocked(api.fetchCardBillAnswers).mockResolvedValue([no('seguro ficticio'), yes('liquidacion mensual', NIMBUS)])
    vi.mocked(api.forgetCardBillAnswer).mockReturnValue(new Promise(() => undefined))
    render(<CaptureCardBillsSetting />)

    fireEvent.click(await screen.findByRole('button', { name: 'Forget SEGURO FICTICIO' }))

    for (const button of screen.getAllByRole('button', { name: /^Forget/ })) expect(button).toBeDisabled()
  })

  it('says why when it cannot forget, and keeps the answer', async () => {
    vi.mocked(api.fetchCardBillAnswers).mockResolvedValue([no('seguro ficticio')])
    vi.mocked(api.forgetCardBillAnswer).mockRejectedValue(new TypeError('Load failed'))
    render(<CaptureCardBillsSetting />)

    fireEvent.click(await screen.findByRole('button', { name: 'Forget SEGURO FICTICIO' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Load failed')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Forget SEGURO FICTICIO' })).toBeEnabled())
    expect(api.fetchCardBillAnswers).toHaveBeenCalledTimes(1)
  })

  it('says why when it cannot read the list', async () => {
    vi.mocked(api.fetchCardBillAnswers).mockRejectedValue(new Error('Request failed (503)'))
    render(<CaptureCardBillsSetting />)

    expect(await screen.findByRole('alert')).toHaveTextContent('Request failed (503)')
    expect(screen.getByText('Card bills')).toBeInTheDocument()
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
  })

  it('stops quietly when it is gone before the list arrives', async () => {
    let answer: (list: api.RememberedCardBill[]) => void = () => undefined
    vi.mocked(api.fetchCardBillAnswers).mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const { unmount } = render(<CaptureCardBillsSetting />)

    unmount()
    answer([no('seguro ficticio')])
    await Promise.resolve()
    expect(screen.queryByText('Card bills')).not.toBeInTheDocument()
  })
})
