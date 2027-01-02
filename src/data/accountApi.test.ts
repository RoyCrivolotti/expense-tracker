/**
 * The page's side of deleting an account: what it reads of each answer, and that "nothing was deleted" is said only on a
 * refusal with a reason (docs/SIGN-IN-CHANGES.md). Nothing here may close the app: the answer that the account is gone
 * is the window's to give.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ACCESS_ANSWER_MS, SIGN_IN_ANSWER_MS } from './answerLimits'
import { checkDeleted, deleteAccount, fetchLeftToThem } from './accountApi'
import { onSessionEnded } from './apiClient'

const json = (
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
const removed = () => json({ error: 'gone', code: 'removed' }, 401, { 'www-authenticate': 'Keel-Session-Ended' })
const noSession = () => json({ error: 'Not signed in' }, 401, { 'www-authenticate': 'Keel-Session' })

let answer: () => Promise<Response>
let fetchMock: ReturnType<typeof vi.fn>
const ended = vi.fn()
let stop: () => void

beforeEach(() => {
  fetchMock = vi.fn(() => answer())
  vi.stubGlobal('fetch', fetchMock)
  stop = onSessionEnded(ended)
  ended.mockClear()
})

afterEach(() => {
  stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('what deleting would leave', () => {
  it('reads what renews and the Shortcut', async () => {
    const left = { renewing: [{ productId: 'p', renewsAt: '2027-01-12T12:00:00.000Z', status: 1 }], captureKey: true }
    answer = () => Promise.resolve(json(left))
    expect(await fetchLeftToThem()).toEqual(left)
  })

  it.each([
    ['an answer of another shape', () => Promise.resolve(json({ renewing: 'none' }))],
    ['an error', () => Promise.resolve(json({ error: 'x' }, 500))],
    ['no connection', () => Promise.reject(new TypeError('offline'))],
  ])('is null for %s', async (_, given) => {
    answer = given
    expect(await fetchLeftToThem()).toBeNull()
  })

  it('is null when the server does not answer in time', async () => {
    vi.useFakeTimers()
    answer = () => new Promise<Response>(() => undefined)
    const asking = fetchLeftToThem()
    await vi.advanceTimersByTimeAsync(ACCESS_ANSWER_MS)
    expect(await asking).toBeNull()
  })
})

describe('deleting', () => {
  it('sends no body, and reads what is left for the person to do', async () => {
    answer = () => Promise.resolve(json({ ok: true, renewing: [], captureKey: true, photosLeft: 0, appleTold: false }))
    expect(await deleteAccount()).toEqual({
      outcome: 'deleted',
      renewing: [],
      captureKey: true,
      photosLeft: 0,
      appleTold: false,
    })
    const [path, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect([path, init.method, init.body]).toEqual(['/api/account', 'DELETE', undefined])
  })

  it('reads an answer it cannot make sense of as the least it can promise', async () => {
    answer = () => Promise.resolve(new Response('not json', { status: 200 }))
    expect(await deleteAccount()).toEqual({
      outcome: 'deleted',
      renewing: [],
      captureKey: false,
      photosLeft: null,
      appleTold: true,
    })
  })

  it('reads the server saying the account is gone as done, and does not close the app itself', async () => {
    answer = () => Promise.resolve(removed())
    expect(await deleteAccount()).toEqual({ outcome: 'gone' })
    expect(ended).not.toHaveBeenCalled()
  })

  it.each(['proof_required', 'carried_over', 'not_set_up', 'nothing_deleted'])('a refusal with %s', async (code) => {
    answer = () => Promise.resolve(json({ error: 'no', code }, code === 'not_set_up' ? 503 : 409))
    expect(await deleteAccount()).toEqual({ outcome: 'refused', code })
  })

  it('a session ended for another reason meanwhile deleted nothing', async () => {
    answer = () => Promise.resolve(json({ code: 'everywhere' }, 401, { 'www-authenticate': 'Keel-Session-Ended' }))
    expect(await deleteAccount()).toEqual({ outcome: 'signed-out', why: 'everywhere' })
  })

  it('a session that ran out meanwhile deleted nothing either', async () => {
    answer = () => Promise.resolve(noSession())
    expect(await deleteAccount()).toEqual({ outcome: 'signed-out', why: 'unsaid' })
  })

  it.each([
    ['an error with no reason', () => json({ error: 'x' }, 502)],
    ['an error that is not JSON', () => new Response('<html>', { status: 500 })],
  ])('%s says nothing of what happened', async (_, given) => {
    answer = () => Promise.resolve(given())
    expect(await deleteAccount()).toEqual({ outcome: 'unknown' })
  })

  it('no connection, or none in time, is not known either', async () => {
    answer = () => Promise.reject(new TypeError('offline'))
    expect(await deleteAccount()).toEqual({ outcome: 'unknown' })
    vi.useFakeTimers()
    answer = () => new Promise<Response>(() => undefined)
    const asking = deleteAccount()
    await vi.advanceTimersByTimeAsync(SIGN_IN_ANSWER_MS)
    expect(await asking).toEqual({ outcome: 'unknown' })
  })
})

describe('the check after an answer that said nothing', () => {
  it.each([
    ['the status answers', () => json({ status: 'allowed' }), 'there'],
    ['it says the account is gone', removed, 'gone'],
    ['it knows no session any more, since the lost answer took the cookie', noSession, 'gone'],
    ['it says something else', () => json({ error: 'x' }, 500), 'unknown'],
  ])('when %s, it is %s', async (_, given, found) => {
    answer = () => Promise.resolve(given())
    expect(await checkDeleted()).toBe(found)
    expect(ended).not.toHaveBeenCalled()
  })

  it('with no connection it cannot say', async () => {
    answer = () => Promise.reject(new TypeError('offline'))
    expect(await checkDeleted()).toBe('unknown')
  })
})
