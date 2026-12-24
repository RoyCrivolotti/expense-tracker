// @vitest-environment node
/**
 * A purchase from the page's side, over the real store routes: the page's own code, the middleware, the routes and their
 * SQL on the real migrations, with Apple in memory and a stand-in for the iPhone app. The app is the part that is not
 * believed, so the breaking cases are an app that lies, and one whose purchases are another person's.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { STORE_CLAIM_MS, STORE_TAG_MS } from '#src/data/answerLimits.ts'
import { claimUnfinished, restorePurchases, subscribe } from '#src/native/purchase.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import {
  STORE_PATHS,
  createStoreWorld,
  type StoreRoute,
  type StoreWorld,
} from '#functions/_shared/testing/storeWorld.ts'

const NOW = new Date(Date.UTC(2027, 2, 31, 23, 59, 0))

/** What the iPhone app holds and says. `says` is its answer to the op that opens something, given the tag. */
class StandInApp {
  held: string[] = []
  acknowledged: string[] = []
  says: (tag: string) => unknown = () => ({ ok: true, outcome: 'cancelled' })

  answer(message: Record<string, unknown>): unknown {
    log.push(`app ${message.op as string}`)
    switch (message.op) {
      case 'hello':
        return { ok: true, version: 1 }
      case 'openStore':
      case 'restore':
        return this.says(message.token as string)
      case 'unfinished':
        return { ok: true, transactions: this.held.map((transactionId) => ({ transactionId })) }
      case 'ack':
        this.acknowledged.push(message.transactionId as string)
        this.held = this.held.filter((id) => id !== message.transactionId)
        return { ok: true }
      default:
        return { ok: false, error: 'unknown-op' }
    }
  }
}

let s: StoreWorld
let app: StandInApp
/** Who is signed in to the page. */
let session: string
let log: string[]
/** Fails a request before it reaches the server. */
let network: (route: StoreRoute) => Promise<void>

beforeEach(() => {
  for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => undefined)
  const sqlite = migratedDatabase()
  s = createStoreWorld({ sqlite, d1: sqliteD1(sqlite, newStats()) }, new Date(NOW))
  app = new StandInApp()
  log = []
  network = () => Promise.resolve()
  vi.stubGlobal('window', {
    webkit: {
      messageHandlers: {
        keel: { postMessage: (message: Record<string, unknown>) => Promise.resolve(app.answer(message)) },
      },
    },
  })
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit): Promise<Response> => {
    const route = (Object.keys(STORE_PATHS) as StoreRoute[]).find((name) => STORE_PATHS[name] === path)
    if (!route) throw new Error(`no route for ${path}`)
    const { transactionId } = JSON.parse((init?.body as string | undefined) ?? '{}') as { transactionId?: string }
    log.push(transactionId ? `${route} ${transactionId}` : route)
    await network(route)
    return s.call(route, session, transactionId ? { body: { transactionId } } : {})
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

async function person() {
  const id = s.addUser({ notEntitledSince: '2027-01-01T00:00:00.000Z' })
  return { id, session: await s.signIn(id) }
}

const handedOver = (
  outcome: string,
  ...ids: string[]
) => ({ ok: true, outcome, transactions: ids.map((transactionId) => ({ transactionId })) })

/** A purchase at Apple that carries `tag`, held by the app as a real one would be. */
function bought(tag: string | null): string {
  const id = s.apple.addPurchase({ appAccountToken: tag }).transaction.transactionId
  app.held.push(id)
  return id
}

const afterHello = () => log.filter((line) => line !== 'app hello')

describe('an app that lies gains nothing', () => {
  it.each(['purchased', 'restored', 'alreadySubscribed'])(
    'a transaction Apple does not know, said to be %s, opens nothing and stays to be asked about again',
    async (outcome) => {
      const ana = await person()
      session = ana.session
      app.says = () => ({ ...handedOver(outcome, '999999999999'), entitled: true, entitlement: { entitled: true } })
      const visit = await subscribe()
      expect(visit.app).toEqual({ outcome, ids: ['999999999999'] })
      expect(visit.claims).toEqual([{ id: '999999999999', said: 'not-yet' }])
      expect(s.rows()).toEqual([])
      expect(s.clockOf(ana.id)).toBe('2027-01-01T00:00:00.000Z')
      expect(app.acknowledged).toEqual([])
    },
  )

  it('another person’s real purchase stays theirs', async () => {
    const [ana, ben] = [await person(), await person()]
    const hers = bought(await s.tagOf(ana.session))
    session = ben.session
    app.says = () => handedOver('purchased', hers)
    expect((await subscribe()).claims).toEqual([{ id: hers, said: 'elsewhere' }])
    expect(s.rows()).toEqual([])
    expect(s.clockOf(ben.id)).not.toBeNull()
  })

  it('a purchase of something Keel does not sell, and one long over, open nothing', async () => {
    const ana = await person()
    session = ana.session
    const tag = await s.tagOf(ana.session)
    const other = s.apple.addPurchase({ productId: 'test_other', appAccountToken: tag }).transaction.transactionId
    const over = s.apple.addPurchase(
      { appAccountToken: tag, purchaseDate: NOW.getTime() - 9e9, expiresDate: NOW.getTime() - 6e9 },
      2,
    ).transaction.transactionId
    app.says = () => handedOver('restored', other, over)
    expect((await restorePurchases()).claims).toEqual([
      { id: other, said: 'not-keels' },
      { id: over, said: 'theirs', entitled: false },
    ])
    expect(s.clockOf(ana.id)).not.toBeNull()
  })

  it('an answer with no transaction is no purchase, whatever it is called', async () => {
    session = (await person()).session
    app.says = () => ({ ok: true, outcome: 'purchased', entitled: true })
    expect(await subscribe()).toEqual({ app: { outcome: 'failed', why: 'failed', told: false }, claims: [] })
    expect(log.some((line) => line.startsWith('claim'))).toBe(false)
  })
})

describe('a second person on the same iPhone', () => {
  it('buys with a tag of their own, and neither gets the other’s purchase', async () => {
    const [ana, ben] = [await person(), await person()]
    const tags: string[] = []
    app.says = (tag) => {
      tags.push(tag)
      return handedOver('purchased', bought(tag))
    }
    for (const { id, session: theirs } of [ana, ben]) {
      session = theirs
      const { claims } = await subscribe()
      expect(claims).toMatchObject([{ said: 'theirs', entitled: true }])
      expect(s.holderOf(s.rows().at(-1)?.original_transaction_id as string)).toBe(id)
    }
    expect(new Set(tags).size).toBe(2)
    expect(s.rows().map((row) => row.user_id)).toEqual([ana.id, ben.id])
  })

  it('is told whose it is when the Apple account is subscribed already, and the first keeps it', async () => {
    const [ana, ben] = [await person(), await person()]
    session = ana.session
    app.says = (tag) => handedOver('purchased', bought(tag))
    const [{ id }] = (await subscribe()).claims as [{ id: string }]
    session = ben.session
    app.says = () => handedOver('alreadySubscribed', id)
    expect((await subscribe()).claims).toEqual([{ id, said: 'elsewhere' }])
    expect(s.rows().map((row) => row.user_id)).toEqual([ana.id])
    expect(s.clockOf(ana.id)).toBeNull()
    expect(s.clockOf(ben.id)).not.toBeNull()
  })

  it('does not take what the first bought and never claimed, and the first still can', async () => {
    const [ana, ben] = [await person(), await person()]
    const hers = bought(await s.tagOf(ana.session))
    session = ben.session
    expect(await claimUnfinished()).toEqual([{ id: hers, said: 'elsewhere' }])
    expect(s.clockOf(ben.id)).not.toBeNull()
    // The app has been told to forget it, and finds it again in what Apple says is running.
    session = ana.session
    app.says = () => handedOver('alreadySubscribed', hers)
    expect((await subscribe()).claims).toEqual([{ id: hers, said: 'theirs', entitled: true }])
  })
})

describe('claiming', () => {
  it('claims what was bought at once, and only then asks what else there is', async () => {
    session = (await person()).session
    const earlier = bought(null)
    let id = ''
    app.says = (tag) => handedOver('purchased', (id = bought(tag)))
    const { claims } = await subscribe()
    expect(claims.map((claim) => claim.id)).toEqual([id, earlier])
    expect(afterHello()).toEqual([
      'token',
      'app openStore',
      `claim ${id}`,
      'app ack',
      'app unfinished',
      `claim ${earlier}`,
      'app ack',
    ])
  })

  it('says the purchase is handed over before the server is asked, and only when one is', async () => {
    session = (await person()).session
    const handed = () => log.push('handed over')
    app.says = (tag) => handedOver('purchased', bought(tag))
    await subscribe(handed)
    expect(afterHello().slice(0, 3)).toEqual(['token', 'app openStore', 'handed over'])
    log = []
    app.says = () => ({ ok: true, outcome: 'cancelled' })
    await subscribe(handed)
    expect(log).not.toContain('handed over')
  })

  it('claims a purchase that the app’s own list has already dropped', async () => {
    session = (await person()).session
    app.says = (tag) => {
      const id = bought(tag)
      app.held = []
      return handedOver('purchased', id)
    }
    expect((await subscribe()).claims).toMatchObject([{ said: 'theirs', entitled: true }])
  })

  it.each([
    { ok: true, outcome: 'cancelled' },
    { ok: true, outcome: 'awaitingApproval' },
    { ok: true, outcome: 'failed', why: 'offline' },
    { ok: false, error: 'busy' },
  ])('after %j it still claims what is waiting', async (answer) => {
    session = (await person()).session
    const waiting = bought(null)
    app.says = () => answer
    expect((await subscribe()).claims).toEqual([{ id: waiting, said: 'theirs', entitled: true }])
  })

  it('lets the app forget it on a final answer alone, so a failure is claimed again', async () => {
    session = (await person()).session
    app.says = (tag) => handedOver('purchased', bought(tag))
    network = (route) => (route === 'claim' ? Promise.reject(new TypeError('Load failed')) : Promise.resolve())
    expect((await subscribe()).claims).toMatchObject([{ said: 'not-yet' }])
    network = () => Promise.resolve()
    s.apple.failNext('getTransactionInfo', 'unavailable')
    expect(await claimUnfinished()).toMatchObject([{ said: 'not-yet' }])
    expect(app.acknowledged).toEqual([])
    expect(await claimUnfinished()).toMatchObject([{ said: 'theirs', entitled: true }])
    expect(app.acknowledged).toHaveLength(1)
    expect(app.held).toEqual([])
  })
})

describe('a server that takes a claim and never answers', () => {
  it('is given up on, and the app keeps the purchase', async () => {
    session = (await person()).session
    const id = bought(null)
    vi.useFakeTimers()
    network = () => new Promise(() => undefined)
    const claims = claimUnfinished()
    await vi.advanceTimersByTimeAsync(STORE_CLAIM_MS)
    expect(await claims).toEqual([{ id, said: 'not-yet' }])
    expect(app.held).toEqual([id])
  })
})

describe('when the purchase screen cannot open', () => {
  it('asks the server for nothing in a browser', async () => {
    session = (await person()).session
    vi.stubGlobal('window', {})
    expect(await subscribe()).toEqual({ app: { outcome: 'failed', why: 'no-app', told: false }, claims: [] })
    expect(log).toEqual([])
  })

  it('opens nothing without the server’s tag, and says whether it was the network', async () => {
    session = 'nobody'
    expect((await subscribe()).app).toEqual({ outcome: 'failed', why: 'failed', told: false })
    network = () => Promise.reject(new TypeError('Load failed'))
    expect((await subscribe()).app).toEqual({ outcome: 'failed', why: 'keel-unreachable', told: false })
    expect(log).not.toContain('app openStore')
  })

  it('does not wait for a tag that never comes', async () => {
    session = (await person()).session
    vi.useFakeTimers()
    network = () => new Promise(() => undefined)
    const visit = subscribe()
    await vi.advanceTimersByTimeAsync(STORE_TAG_MS)
    expect((await visit).app).toEqual({ outcome: 'failed', why: 'keel-unreachable', told: false })
  })
})
