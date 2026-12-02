import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchCardBillAnswers, forgetCardBillAnswer, type RememberedCardBill } from './captureCardBillsApi'

const answer = (
  status: number,
  body: unknown,
) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
afterEach(() => vi.unstubAllGlobals())

function stub(
  status: number,
  body: unknown,
) {
  const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(answer(status, body)))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const YES: RememberedCardBill = {
  key: 'liquidacion mensual',
  answer: 'yes',
  card: { id: 4, name: 'Nimbus Rewards', active: true },
  updatedAt: '2027-03-06T09:00:00.000Z',
}

describe('card-bill answer calls', () => {
  it('reads the remembered answers', async () => {
    const fetchMock = stub(200, { cardBills: [YES] })

    expect(await fetchCardBillAnswers()).toEqual([YES])
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/capture-card-bills')
  })

  it('forgets one by the key in its body, never in the address', async () => {
    const fetchMock = stub(200, { ok: true })

    await forgetCardBillAnswer('liquidacion mensual')

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/capture-card-bills')
    expect(init).toMatchObject({ method: 'DELETE' })
    expect(JSON.parse(init.body as string)).toEqual({ key: 'liquidacion mensual' })
  })

  it('takes a 404 as already forgotten', async () => {
    stub(404, { error: 'Answer not found' })

    await expect(forgetCardBillAnswer('liquidacion mensual')).resolves.toBeUndefined()
  })

  it('passes any other failure on', async () => {
    stub(500, { error: 'Internal error' })

    await expect(forgetCardBillAnswer('liquidacion mensual')).rejects.toMatchObject({ status: 500 })
  })

  it('passes a network failure on', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Load failed')))

    await expect(forgetCardBillAnswer('liquidacion mensual')).rejects.toThrow()
  })
})
