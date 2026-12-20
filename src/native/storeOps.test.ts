/**
 * The store ops as the page meets them, against a handler made here. What leads is an app that is absent, older or newer
 * than the page, or that answers what no app should: each is a named outcome, and none is waited for.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HELLO_MS } from './keelChannel'
import { acknowledge, manageInApp, openStore, restoreInApp, unfinishedInApp, type StoreOutcome } from './storeOps'

type Answer = (message: Record<string, unknown>) => unknown

/** An app that answers `hello` as every version must, and the rest as `answer` does. */
function installApp(
  answer: Answer,
  hello: unknown = { ok: true, version: 1 },
) {
  const postMessage = vi.fn((message: Record<string, unknown>) =>
    Promise.resolve(message.op === 'hello' ? hello : answer(message)),
  )
  vi.stubGlobal('webkit', { messageHandlers: { keel: { postMessage } } })
  return () => postMessage.mock.calls.map(([message]) => message).filter(({ op }) => op !== 'hello')
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const TAG = '00000000-0000-4000-8000-000000000001'
const opened = () => openStore(TAG)
const ids = (...list: unknown[]) => list.map((transactionId) => ({ transactionId }))
const failed = (
  why: string,
  told = false,
) => ({ outcome: 'failed', why, told })

const OPS: [string, () => Promise<StoreOutcome>][] = [
  ['openStore', opened],
  ['restore', restoreInApp],
  ['manage', manageInApp],
]

describe.each(OPS)('%s, where the app cannot do it', (op, ask) => {
  it('says so in a browser', async () => {
    expect(await ask()).toEqual(failed('no-app'))
  })

  it('asks for an update of an app older than the op', async () => {
    const asked = installApp(() => ({ ok: false, error: 'unknown-op' }))
    expect(await ask()).toEqual(failed('update-app'))
    expect(asked().map((message) => message.op)).toEqual([op])
  })

  it('asks for an update, and for nothing else, where hello says another version', async () => {
    const asked = installApp(() => ({ ok: true }), { ok: true, version: 2 })
    expect(await ask()).toEqual(failed('update-app'))
    expect(asked()).toEqual([])
  })

  it('does not wait for an app that never answers', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('webkit', { messageHandlers: { keel: { postMessage: () => new Promise(() => undefined) } } })
    const asked = ask()
    await vi.advanceTimersByTimeAsync(HELLO_MS)
    expect(await asked).toEqual(failed('update-app'))
  })

  it.each([
    ['busy', 'busy'],
    ['no-click', 'no-click'],
    ['offline', 'offline'],
    ['not-allowed', 'not-allowed'],
    ['not-sold-here', 'not-sold-here'],
    ['bad-tag', 'failed'],
    ['refused', 'failed'],
    ['a word of a later app', 'failed'],
    [7, 'failed'],
    [undefined, 'failed'],
  ])('reads the app’s word %s as %s', async (error, why) => {
    installApp(() => ({ ok: false, error }))
    expect(await ask()).toEqual(failed(why))
  })

  it('reads a handler that fails as a failure', async () => {
    installApp(() => Promise.reject(new Error('gone')))
    expect(await ask()).toEqual(failed('failed'))
  })
})

describe('what comes of the purchase screen', () => {
  it('sends the tag and nothing else', async () => {
    const asked = installApp(() => ({ ok: true, outcome: 'cancelled' }))
    await opened()
    expect(asked()).toEqual([{ op: 'openStore', token: TAG }])
  })

  it.each<[unknown, unknown]>([
    [
      { outcome: 'purchased', transactions: ids('12') },
      { outcome: 'purchased', ids: ['12'] },
    ],
    [
      { outcome: 'restored', transactions: ids('12', '13') },
      { outcome: 'restored', ids: ['12', '13'] },
    ],
    [
      { outcome: 'alreadySubscribed', transactions: ids('12') },
      { outcome: 'alreadySubscribed', ids: ['12'] },
    ],
    [{ outcome: 'awaitingApproval' }, { outcome: 'awaitingApproval' }],
    [{ outcome: 'cancelled' }, { outcome: 'cancelled' }],
    [{ outcome: 'failed', why: 'not-allowed' }, failed('not-allowed', true)],
    [{ outcome: 'failed', why: 'something new' }, failed('failed', true)],
    // What no app should say.
    [{ outcome: 'purchased' }, failed('failed')],
    [{ outcome: 'purchased', transactions: ids(12, '../refresh', '1'.repeat(65), '', null) }, failed('failed')],
    [{ outcome: 'purchased', transactions: [null, 'x'] }, failed('failed')],
    [{ outcome: 'gifted', transactions: ids('12') }, failed('update-app')],
    [{ entitled: true }, failed('update-app')],
  ])('%j is %j', async (answer, outcome) => {
    installApp(() => ({ ok: true, ...(answer as object) }))
    expect(await opened()).toEqual(outcome)
  })

  it('is waited for as long as the person takes', async () => {
    vi.useFakeTimers()
    let close: (answer: unknown) => void = () => undefined
    installApp(() => new Promise((resolve) => (close = resolve)))
    let came: unknown = null
    void opened().then((outcome) => (came = outcome))
    await vi.advanceTimersByTimeAsync(9 * 60_000)
    expect(came).toBeNull()
    close({ ok: true, outcome: 'cancelled' })
    await vi.advanceTimersByTimeAsync(0)
    expect(came).toEqual({ outcome: 'cancelled' })
  })
})

describe('the other ops', () => {
  it('tells a restore that found nothing from one the person backed out of', async () => {
    installApp(() => ({ ok: true, outcome: 'nothingToRestore' }))
    expect(await restoreInApp()).toEqual({ outcome: 'nothingToRestore' })
    installApp(() => ({ ok: true, outcome: 'cancelled' }))
    expect(await restoreInApp()).toEqual({ outcome: 'cancelled' })
  })

  it('says only that Apple’s sheet has closed, whatever was done in it', async () => {
    installApp(() => ({ ok: true, outcome: 'purchased', transactions: ids('12') }))
    expect(await manageInApp()).toEqual({ outcome: 'managed' })
  })

  it('lists what the app holds, and nothing where there is no list', async () => {
    expect(await unfinishedInApp()).toEqual([])
    installApp(() => ({ ok: true, transactions: ids('12', 13, '14') }))
    expect(await unfinishedInApp()).toEqual(['12', '14'])
    installApp(() => ({ ok: false, error: 'unknown-op' }))
    expect(await unfinishedInApp()).toEqual([])
  })

  it('acknowledges by id, and takes no word that it is not held as a failure', async () => {
    const asked = installApp(() => ({ ok: false, error: 'not-held' }))
    await expect(acknowledge('12')).resolves.toBeUndefined()
    expect(asked()).toEqual([{ op: 'ack', transactionId: '12' }])
  })
})
