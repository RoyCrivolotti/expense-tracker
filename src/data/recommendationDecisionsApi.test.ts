import { afterEach, describe, expect, it, vi } from 'vitest'
import { dismissDuplicateRecommendation, dismissRecommendation, linkRecommendation } from './recommendationDecisionsApi'

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
const ID = '0b0c0d0e-1111-4222-8333-444455556666'
const CHARGE = '0b0c0d0e-1111-4222-8333-777788889999'

afterEach(() => vi.unstubAllGlobals())

function stub(body: unknown) {
  const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(ok(body)))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('recommendation decisions', () => {
  it('dismisses with no body', async () => {
    const fetchMock = stub({ ok: true })

    await dismissRecommendation(ID)

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(`/api/recommendations/${ID}/dismiss`)
    expect(init.method).toBe('POST')
    expect(init.body).toBeUndefined()
  })

  it('dismisses an announcement as the duplicate of the charge it names', async () => {
    const fetchMock = stub({ ok: true })

    await dismissDuplicateRecommendation(ID, CHARGE)

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(`/api/recommendations/${ID}/dismiss-duplicate`)
    expect(init.method).toBe('POST')
    expect(init.body).toBe(`{"charge":"${CHARGE}"}`)
  })

  it('links to the row the person typed', async () => {
    const fetchMock = stub({ ok: true })

    await linkRecommendation(ID, 12)

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(`/api/recommendations/${ID}/link`)
    expect(init.body).toBe('{"transactionId":12}')
  })
})
