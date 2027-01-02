import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchAccessStatus } from './accessApi'
import { noteAccountHere, openPageFor } from './accountHere'
import { noteLeaving } from './noteLeaving'
import {
  ApiError,
  NOT_SAVED_UNSUBSCRIBED,
  isAccessDenied,
  isNotSaved,
  isOwnSignInWanted,
  isSignInWanted,
  notSubscribed,
  onSessionEnded,
  req,
  reqKept,
  reqMultipart,
  wasRefused,
} from './apiClient'
import { apiLedgerParts } from './apiLedgerParts'
import { browserReceiptDelivery } from './receiptDownload'
import { onWriteReceipt } from './writeReceipts'

function response(
  body: unknown,
  init: ResponseInit = {},
): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
    ...init,
  })
}

/** Storage for the note of who is signed in (`accountHere.ts`), which this environment has none of. */
function installNote() {
  const kept = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (
      key: string,
      value: string,
    ) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('req', () => {
  it('returns the parsed body', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ id: 1 })))

    await expect(req<{ id: number }>('/x')).resolves.toEqual({ id: 1 })
  })

  it('sends credentials, so the Access cookie rides along', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({}))
    vi.stubGlobal('fetch', fetchMock)

    await req('/x')

    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ credentials: 'same-origin' })
  })

  it('turns the server’s {error} into an ApiError carrying the status', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ error: 'Invalid flagId' }, { status: 400 })))

    await expect(req('/x')).rejects.toMatchObject({ message: 'Invalid flagId', status: 400 })
  })

  it('falls back to a generic message when the body is not JSON', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('nope', { status: 503 })))

    await expect(req('/x')).rejects.toMatchObject({ message: 'Request failed (503)', status: 503 })
  })

  it('reads a refusal for want of a subscription as one said elsewhere, with the body kept', async () => {
    const body = { error: 'A subscription is needed', code: 'subscription_required' }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(body, { status: 402 })))

    const refusal = await req('/x', { method: 'POST' }).catch((error: unknown) => error)
    expect(refusal).toMatchObject({ message: NOT_SAVED_UNSUBSCRIBED, status: 402, body })
    expect(isNotSaved(refusal)).toBe(true)
    expect(isNotSaved(notSubscribed())).toBe(true)
    expect(isNotSaved(new ApiError('Invalid flagId', 400))).toBe(false)
  })
})

describe('a redirect in answer to a request', () => {
  /** What a browser hands a request that asked not to follow redirects: nothing of the answer but that it was one. */
  const redirected = { type: 'opaqueredirect', status: 0, ok: false } as Response

  it('is Access asking for a sign-in, which is neither a refusal of the person nor an error of the server', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(redirected))
    const error = await req('/x', { redirect: 'manual' }).catch((caught: unknown) => caught)
    expect(isSignInWanted(error)).toBe(true)
    expect(isAccessDenied(error)).toBe(false)
    expect(error).not.toBeInstanceOf(ApiError)
  })

  it('is what the access check asks to be shown, by not following it', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({ status: 'allowed', email: 'someone@example.com' }))
    vi.stubGlobal('fetch', fetchMock)
    await fetchAccessStatus()
    expect(fetchMock).toHaveBeenCalledWith('/api/access/status', expect.objectContaining({ redirect: 'manual' }))
  })

  it.each([
    ['a refusal', new ApiError('Not allowed', 403)],
    ['a network that failed', new TypeError('Load failed')],
  ])('is not what %s is', (_, error) => {
    expect(isSignInWanted(error)).toBe(false)
  })
})

describe('a 401 that says what became of the session', () => {
  const told = vi.fn()
  let stop: () => void = () => {}
  beforeEach(() => {
    installNote()
    noteAccountHere('u1041')
    told.mockClear()
    stop = onSessionEnded(told)
  })
  afterEach(() => stop())

  const answering = (
    status: number,
    mark?: string,
  ) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          response({ error: 'Not signed in' }, { status, ...(mark ? { headers: { 'WWW-Authenticate': mark } } : {}) }),
        ),
      ),
    )
  const failureOf = (ask: () => Promise<unknown>) =>
    ask().then(
      () => undefined,
      (caught: unknown) => caught,
    )
  const everyWay = [
    ['req', () => req('/x', { method: 'POST' })],
    ['reqMultipart', () => reqMultipart('/x', new FormData())],
    ['a part of the ledger', () => apiLedgerParts.readReferencePart()],
    ['the export', () => apiLedgerParts.readTransactionExport()],
  ] as const

  it.each(everyWay)('that it ran out is a sign-in wanted and no refusal of the person, asked by %s', async (_, ask) => {
    answering(401, 'Keel-Session')
    const error = await failureOf(ask)
    expect(isSignInWanted(error)).toBe(true)
    expect(isAccessDenied(error)).toBe(false)
    // The server answered, so a write it was asked for was not saved.
    expect(wasRefused(error)).toBe(true)
    expect(told).not.toHaveBeenCalled()
  })

  it.each([...everyWay, ['a receipt', () => browserReceiptDelivery.fetchReceipt(1)] as const])(
    'that it was ended is told to whoever listens, asked by %s',
    async (_, ask) => {
      answering(401, 'Keel-Session-Ended')
      const error = await failureOf(ask)
      expect(isSignInWanted(error)).toBe(false)
      expect(told).toHaveBeenCalledTimes(1)
    },
  )

  it.each([
    [401, undefined],
    [401, 'Cloudflare-Access realm="Keel-Session"'],
    [403, 'Keel-Session-Ended'],
    [403, 'Keel-Session'],
  ])('is read from a 401 and its whole header: a %i with %s is a refusal as before', async (status, mark) => {
    answering(status, mark)
    const error = await failureOf(() => req('/x'))
    expect(isAccessDenied(error)).toBe(true)
    expect(isSignInWanted(error)).toBe(false)
    expect(told).not.toHaveBeenCalled()
  })

  it.each([
    ['when nothing is written down of who was signed in', null, null],
    ['when someone else has signed in since it was asked', 'u1041', 'u1042'],
    ['when another tab has already ended it, and it may be someone else’s turn', 'u1041', ''],
  ])('that it was ended is a plain refusal %s', async (_, before, after) => {
    noteAccountHere(before)
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        noteAccountHere(after)
        return Promise.resolve(response({}, { status: 401, headers: { 'WWW-Authenticate': 'Keel-Session-Ended' } }))
      }),
    )
    const error = await failureOf(() => req('/x'))
    expect(isAccessDenied(error)).toBe(true)
    expect(told).not.toHaveBeenCalled()
    // Whoever it is about, it came from the app's own sign-in, which has a screen to sign in at.
    expect(isOwnSignInWanted(error)).toBe(true)
  })

  it.each([
    ['the person who asked to leave is told', 'u1041', '/api/access/status', 1],
    ['and so when asked with nobody there', 'u1041', '/api/access/status?unattended', 1],
    ['an answer to another request settles nothing', 'u1041', '/api/expenses/months', 0],
    ['nor one sent before they had signed in', '', '/api/access/status', 0],
  ])('that nobody is signed in is the end of a session that was left: %s', async (_, before, url, times) => {
    noteAccountHere(before)
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        noteAccountHere('u1041')
        void noteLeaving('u1041', 'removed')
        return Promise.resolve(response({}, { status: 401, headers: { 'WWW-Authenticate': 'Keel-Session' } }))
      }),
    )
    expect(isSignInWanted(await failureOf(() => req(url)))).toBe(true)
    expect(told).toHaveBeenCalledTimes(times)
  })

  it('is told no more to whoever stopped listening', async () => {
    stop()
    answering(401, 'Keel-Session-Ended')
    await failureOf(() => req('/x'))
    expect(told).not.toHaveBeenCalled()
  })
})

describe('a page whose session is now someone else’s', () => {
  const sent = vi.fn(() => Promise.resolve(response({})))
  beforeEach(() => {
    installNote()
    sent.mockClear()
    vi.stubGlobal('fetch', sent)
    noteAccountHere('u1041')
    openPageFor('u1041')
  })
  afterEach(() => openPageFor(null))

  it('is refused a sign-out too, which would end the other person’s session, but may sign in', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({}))
    vi.stubGlobal('fetch', fetchMock)
    noteAccountHere('u1042')
    for (const route of ['sign-out', 'sign-out-everywhere'])
      await expect(req(`/api/auth/${route}`, { method: 'POST' })).rejects.toThrow()
    expect(fetchMock).not.toHaveBeenCalled()
    await req('/api/auth/start', { method: 'POST' })
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it.each([
    ['someone else signed in', 'u1042'],
    ['the session was ended', ''],
  ])('sends nothing more once %s in another tab, a read or a write, and says it was not saved', async (_, now) => {
    await req('/api/expenses/transactions', { method: 'POST' })
    expect(sent).toHaveBeenCalledTimes(1)
    noteAccountHere(now)
    const asks = [
      () => req('/api/expenses/transactions', { method: 'POST' }),
      () => reqKept('/api/recommendations/x/dismiss', { method: 'POST' }),
      () => reqMultipart('/api/expenses/attachments', new FormData()),
      () => apiLedgerParts.readReferencePart(),
      () => browserReceiptDelivery.fetchReceipt(1),
    ]
    for (const ask of asks) expect(wasRefused(await ask().catch((caught: unknown) => caught))).toBe(true)
    expect(sent).toHaveBeenCalledTimes(1)
  })

  it('still asks who is signed in, and can sign in', async () => {
    noteAccountHere('u1042')
    await req('/api/access/status')
    await req('/api/auth/start', { method: 'POST' })
    expect(sent).toHaveBeenCalledTimes(2)
  })

  it('is no page at today’s address, whatever is written down', async () => {
    openPageFor(null)
    noteAccountHere('u1042')
    await req('/api/expenses/transactions', { method: 'POST' })
    expect(sent).toHaveBeenCalledTimes(1)
  })
})

describe('reqMultipart', () => {
  it('posts the form and returns the parsed body', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({ id: 9 }))
    vi.stubGlobal('fetch', fetchMock)
    const form = new FormData()
    form.set('a', 'b')

    await expect(reqMultipart<{ id: number }>('/upload', form)).resolves.toEqual({ id: 9 })
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: 'POST', body: form })
  })

  it('sets no content-type, so the browser can write the multipart boundary', async () => {
    // Supplying one corrupts the body: the boundary would be missing.
    const fetchMock = vi.fn().mockResolvedValue(response({}))
    vi.stubGlobal('fetch', fetchMock)

    await reqMultipart('/upload', new FormData())

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit
    expect(init.headers).toBeUndefined()
  })

  it('surfaces a rejection the same way req does', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(response({ error: 'Receipts must be 5 MB or smaller' }, { status: 400 })),
    )

    await expect(reqMultipart('/upload', new FormData())).rejects.toBeInstanceOf(ApiError)
  })
})

describe('the receipt of a write', () => {
  const told: unknown[] = []
  const written = (headers: Record<string, string>) =>
    response({}, { headers: { 'content-type': 'application/json', ...headers } })
  let stop: () => void = () => {}

  beforeEach(() => {
    stop = onWriteReceipt((receipt) => told.push(receipt))
  })

  afterEach(() => {
    stop()
    told.length = 0
  })

  it('is passed on by req', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(written({ 'x-revision-before': 'aa', 'x-revision-after': 'bb' })))

    await req('/x', { method: 'POST' })

    expect(told).toEqual([{ before: 'aa', after: 'bb' }])
  })

  it('is passed on by reqMultipart', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(written({ 'x-revision-before': 'aa' })))

    await reqMultipart('/x', new FormData())

    expect(told).toEqual([{ before: 'aa', after: null }])
  })

  it('is not passed on when the body could not be read, since the caller never shows that write', async () => {
    const unreadable = () =>
      Promise.resolve(
        new Response('not json', { status: 200, headers: { 'x-revision-before': 'aa', 'x-revision-after': 'bb' } }),
      )
    vi.stubGlobal('fetch', vi.fn().mockImplementation(unreadable))

    await expect(req('/x', { method: 'POST' })).rejects.toThrow()
    await expect(reqMultipart('/x', new FormData())).rejects.toThrow()

    expect(told).toEqual([])
  })

  it('is not made up for a response without one', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(written({})))

    await req('/x')

    expect(told).toEqual([])
  })

  it('is not passed on for a request that failed', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(response({ error: 'no' }, { status: 409, headers: { 'x-revision-before': 'aa' } })),
    )

    await expect(req('/x', { method: 'POST' })).rejects.toBeInstanceOf(ApiError)

    expect(told).toEqual([])
  })

  it('is not passed on to whoever stopped listening', async () => {
    stop()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(written({ 'x-revision-before': 'aa' })))

    await req('/x', { method: 'POST' })

    expect(told).toEqual([])
  })
})

describe('wasRefused', () => {
  it.each([400, 401, 409, 422, 499])('is true for a %i, which the server answered and did not save', (status) => {
    expect(wasRefused(new ApiError('no', status))).toBe(true)
  })

  it.each([500, 502, 503, 504])('is false for a %i, which may have been saved before it failed', (status) => {
    expect(wasRefused(new ApiError('down', status))).toBe(false)
  })

  it('is false for a request that never got an answer, and for anything that is not an ApiError', () => {
    expect(wasRefused(new TypeError('Failed to fetch'))).toBe(false)
    expect(wasRefused({ status: 400 })).toBe(false)
    expect(wasRefused('no')).toBe(false)
  })
})
