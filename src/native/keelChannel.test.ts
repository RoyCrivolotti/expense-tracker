/**
 * The page's side of the channel to the iPhone app, against a handler made here. What leads is every way the app can be
 * absent, or there and of no use: the two are told apart, and the page never waits for either.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HELLO_MS, appHere, signInThroughApp } from './keelChannel'

type Answer = (message: Record<string, unknown>) => unknown

/** Puts a handler of WebKit's shape in the page, which answers what `answer` does. */
function installApp(answer: Answer) {
  const postMessage = vi.fn((message: Record<string, unknown>) => Promise.resolve(answer(message)))
  vi.stubGlobal('webkit', { messageHandlers: { keel: { postMessage } } })
  return postMessage
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const ADDRESS = 'https://provider.example/authorize?state=x'

describe('whether the page is in the app', () => {
  it('is said by a handler that answers hello with the version this page speaks', async () => {
    const postMessage = installApp(() => ({ ok: true, version: 1 }))
    expect(await appHere()).toBe('ready')
    expect(postMessage.mock.calls).toEqual([[{ op: 'hello' }]])
  })

  it.each<[string, unknown]>([
    ['no webkit', undefined],
    ['no handlers', {}],
    ['another app’s handlers', { messageHandlers: { other: { postMessage: () => Promise.resolve({ ok: true }) } } }],
  ])('is not with %s: that is a browser', async (_, webkit) => {
    vi.stubGlobal('webkit', webkit)
    expect(await appHere()).toBe('none')
    expect(await signInThroughApp(ADDRESS)).toEqual({ outcome: 'failed' })
  })

  it.each<[string, Answer]>([
    ['another version', () => ({ ok: true, version: 2 })],
    ['a version that is only like it', () => ({ ok: true, version: '1' })],
    ['no version', () => ({ ok: true })],
    ['a refusal', () => ({ ok: false, error: 'refused', version: 1 })],
    ['nothing', () => null],
    ['something that is no answer', () => 'hello'],
    ['an error', () => Promise.reject(new Error('gone'))],
  ])('is still so, with nothing to be done there, when hello is answered with %s', async (_, answer) => {
    installApp(answer)
    expect(await appHere()).toBe('unusable')
  })

  it.each<[string, unknown]>([
    [
      'throws',
      () => {
        throw new Error('gone')
      },
    ],
    ['takes no message', undefined],
  ])('is the same for a handler that %s', async (_, postMessage) => {
    vi.stubGlobal('webkit', { messageHandlers: { keel: { postMessage } } })
    expect(await appHere()).toBe('unusable')
  })

  it('is the same when hello is not answered in time, and nobody waits longer', async () => {
    vi.useFakeTimers()
    installApp(() => new Promise(() => undefined))
    const asked = appHere()
    await vi.advanceTimersByTimeAsync(HELLO_MS)
    expect(await asked).toBe('unusable')
  })

  it('is never told by what the browser says it is', async () => {
    vi.stubGlobal('navigator', { userAgent: 'Keel/1.0 (iPhone; WKWebView)', standalone: true })
    expect(await appHere()).toBe('none')
  })
})

describe('a sign-in in the app’s sheet', () => {
  it('sends the address and nothing more, and resolves when the sheet has closed, however long that takes', async () => {
    vi.useFakeTimers()
    let close: (answer: unknown) => void = () => undefined
    const postMessage = installApp(() => new Promise((resolve) => (close = resolve)))
    let came: unknown = null
    void signInThroughApp(ADDRESS).then((outcome) => (came = outcome))
    await vi.advanceTimersByTimeAsync(9 * 60_000)
    expect(came).toBeNull()
    close({ ok: true, outcome: 'returned', handover: 'abc', more: 'ignored' })
    await vi.advanceTimersByTimeAsync(0)
    expect(came).toEqual({ outcome: 'returned', handover: 'abc' })
    expect(postMessage.mock.calls).toEqual([[{ op: 'signIn', authorizeUrl: ADDRESS }]])
  })

  it.each<[string, unknown, unknown]>([
    ['a cancel', { ok: true, outcome: 'cancelled' }, { outcome: 'cancelled' }],
    [
      'the server’s word',
      { ok: true, outcome: 'refused', why: 'needs-help' },
      { outcome: 'refused', why: 'needs-help' },
    ],
    ['a refusal with no word', { ok: true, outcome: 'refused' }, { outcome: 'failed' }],
    ['a return with no hand-over', { ok: true, outcome: 'returned' }, { outcome: 'failed' }],
    ['a hand-over that is no text', { ok: true, outcome: 'returned', handover: 7 }, { outcome: 'failed' }],
    ['an app that does not know the op', { ok: false, error: 'unknown-op' }, { outcome: 'failed' }],
    ['a hand-over beside a refusal', { ok: false, outcome: 'returned', handover: 'abc' }, { outcome: 'failed' }],
    ['an outcome it does not know', { ok: true, outcome: 'later' }, { outcome: 'failed' }],
  ])('that ends in %s says so', async (_, answer, outcome) => {
    installApp(() => answer)
    expect(await signInThroughApp(ADDRESS)).toEqual(outcome)
  })
})
