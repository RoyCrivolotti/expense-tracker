import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  answerSame,
  dismissRecommendation,
  markCardBill,
  markNotCardBill,
  muteWording,
} from './recommendationDecisionsApi'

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

  it('lets the browser finish a decision sent as the page closes', async () => {
    const fetchMock = stub({ ok: true })

    await dismissRecommendation(ID)

    expect((fetchMock.mock.calls[0] as [string, RequestInit])[1].keepalive).toBe(true)
  })

  it('answers about the payment that goes, with the other item and what was seen of both', async () => {
    const fetchMock = stub({ ok: true })
    const seen = { amountCents: 1250, text: 'CAFE', otherText: null }

    await answerSame(ID, true, { other: { payment: CHARGE }, seen })
    await answerSame(ID, false, {
      other: { entry: 7 },
      seen,
      saved: { date: '2026-11-10', type: 'expense', amountCents: 5 },
    })

    const [yes, no] = fetchMock.mock.calls as Array<[string, RequestInit]>
    expect(yes![0]).toBe(`/api/recommendations/${ID}/same`)
    expect(JSON.parse(yes![1].body as string)).toEqual({ payment: CHARGE, seen })
    expect(no![0]).toBe(`/api/recommendations/${ID}/different`)
    expect(JSON.parse(no![1].body as string)).toEqual({
      entry: 7,
      seen,
      saved: { date: '2026-11-10', type: 'expense', amountCents: 5 },
    })
  })

  it('mutes a wording with the payment it was chosen from', async () => {
    const fetchMock = stub({ ok: true })

    await muteWording(CHARGE, ID, true)

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(`/api/capture-templates/${CHARGE}/ignore`)
    expect(init.method).toBe('POST')
    expect(init.body).toBe(`{"recommendationId":"${ID}","confirmed":true}`)
  })

  it('marks a card bill with the statement and the other payments it takes', async () => {
    const fetchMock = stub({ ok: true })

    await markCardBill(ID, { accountId: 7, statement: { yearMonth: '2027-02', paidOn: '2027-03-05' }, with: [CHARGE] })

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(`/api/recommendations/${ID}/card-bill`)
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual({
      accountId: 7,
      yearMonth: '2027-02',
      paidOn: '2027-03-05',
      with: [CHARGE],
    })
  })

  it('marks a card bill with no statement to write when it was paid already', async () => {
    const fetchMock = stub({ ok: true })

    await markCardBill(ID, { accountId: 7, statement: null, with: [] })

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(JSON.parse(init.body as string)).toEqual({ accountId: 7, with: [] })
  })

  it('says a payment is not a card bill, with no body', async () => {
    const fetchMock = stub({ ok: true })

    await markNotCardBill(ID)

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(`/api/recommendations/${ID}/not-card-bill`)
    expect(init.body).toBeUndefined()
  })
})
