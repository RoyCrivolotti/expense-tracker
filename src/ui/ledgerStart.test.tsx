/**
 * The start of a ledger over every kind of device and server: with a saved copy and without, a server that is fast,
 * slow, failing or refusing, each of the start's requests being the one at fault, and a copy that is someone else's.
 * The clock is the test's, so a wait is exactly the limit and never the machine's.
 */
import { act, renderHook } from '@testing-library/react'
import { useLayoutEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LEDGER_ANSWER_MS } from '../data/answerLimits'
import { ApiError, SignInWantedError } from '../data/apiClient'
import { sortedMonths } from '../domain/engine/dates'
import { HYDRATED_DATA_MONTHS } from '../domain/ledger'
import { makeAttachment, makeTransaction } from '../testing/factories'
import { type FakeIndexedDb, installFakeIndexedDb } from '../testing/fakeIndexedDb'
import { type TestSource, memorySource } from '../testing/ledgerSource'
import { syntheticLedger } from '../testing/syntheticLedger'
import { type LedgerDataOptions, useLedgerData } from './useLedgerData'

const OWNER = 'alex@example.com'
const OTHER = 'sam@example.com'
/** More months than a window holds as rows, so that an open reads the reference, rows and sums. */
const dataset = syntheticLedger({ months: HYDRATED_DATA_MONTHS + 7, perMonth: 4, seed: 3 })
const months = sortedMonths(dataset.transactions.map((t) => t.budgetMonth))
const newest = months.at(-1)!

const PARTS = { reference: 'readReferencePart', rows: 'readMonthsPart', sums: 'readCubePart' } as const
type Part = keyof typeof PARTS
const EACH_PART = Object.keys(PARTS) as Part[]

let fake: FakeIndexedDb

function setOnline(online: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online })
}

beforeEach(() => {
  fake = installFakeIndexedDb()
  setOnline(true)
})

afterEach(() => {
  vi.useRealTimers()
  fake.uninstall()
  setOnline(true)
})

const stored = (owner = OWNER) => fake.stores.get('snapshots')?.get(`ledger:${owner}`)
const storedKeys = () => [...(fake.stores.get('snapshots')?.keys() ?? [])]

/** The fake store takes a few milliseconds of the clock to hand a copy over, so a limit is checked to within this. */
const SETTLE_MS = 20

/** Lets everything that is due run: the store's answers, the reads, and `ms` of the clock. */
const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))

/** The device has been used online by `owner`, so it holds their copy. The clock is the test's from here on. */
async function withCopy(owner = OWNER) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const hook = renderHook(() => useLedgerData(memorySource(dataset), { owner }))
  await pass(50)
  expect(stored(owner)).toBeDefined()
  hook.unmount()
}

async function withoutCopy() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  await Promise.resolve()
}

/** Holds every read of `part` until `release`, as a connection that takes the request and does not answer. */
function stall(
  source: TestSource,
  part: Part,
) {
  let release = () => undefined as void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const read = source[PARTS[part]].bind(source) as (...args: unknown[]) => Promise<unknown>
  Object.assign(source, { [PARTS[part]]: (...args: unknown[]) => gate.then(() => read(...args)) })
  return release
}

function failWith(
  source: TestSource,
  part: Part,
  error: Error,
) {
  Object.assign(source, { [PARTS[part]]: () => Promise.reject(error) })
}

function open(
  source: TestSource,
  options: LedgerDataOptions = { owner: OWNER },
) {
  return renderHook((props: LedgerDataOptions) => useLedgerData(source, props), { initialProps: options })
}

const descriptions = (data: ReturnType<typeof useLedgerData>) =>
  data.model?.dataset.transactions.map((t) => t.description)

describe('with a saved copy, a server that answers', () => {
  it('shows the copy at once, read-only, with nothing said of the server, and then the server’s rows', async () => {
    await withCopy()
    const source = memorySource(dataset)
    const release = stall(source, 'reference')
    const { result } = open(source)
    await pass(10)

    expect(result.current.status).toBe('ready')
    expect(result.current.fromCache).toBe(true)
    expect(result.current.catchingUp).toBe(true)
    expect(result.current.snapshotAt).toBeDefined()
    expect(result.current.model!.months.at(-1)).toBe(newest)

    release()
    await pass(10)
    expect(result.current.status).toBe('ready')
    expect(result.current.fromCache).toBe(false)
    expect(result.current.catchingUp).toBeUndefined()
    expect(source.calls.filter((call) => call === 'reference')).toHaveLength(1)
  })

  it('never draws the copy as one the server could not be reached for, not for a frame', async () => {
    await withCopy()
    const drawn: string[] = []
    const source = memorySource(dataset)
    renderHook(() => {
      const data = useLedgerData(source, { owner: OWNER })
      if (data.status === 'ready') drawn.push(data.fromCache ? (data.catchingUp ? 'copy, reading' : 'copy') : 'live')
      return data
    })
    await pass(10)
    expect(new Set(drawn)).toEqual(new Set(['copy, reading', 'live']))
    expect(drawn.at(-1)).toBe('live')
  })

  it('says nothing when the ledger is as the copy has it', async () => {
    await withCopy()
    const { result } = open(memorySource(dataset))
    await pass(10)
    expect(result.current.fromCache).toBe(false)
    expect(result.current.refreshOutcome).toBeNull()
  })

  it('says it was updated when the ledger has moved since the copy was saved', async () => {
    await withCopy()
    const source = memorySource({
      ...dataset,
      transactions: [
        ...dataset.transactions,
        makeTransaction({ id: 900_001, date: `${newest}-03`, budgetMonth: newest, description: 'Added elsewhere' }),
      ],
    })
    source.move('moved')
    const release = stall(source, 'sums')
    const { result } = open(source)
    await pass(10)
    expect(descriptions(result.current)).not.toContain('Added elsewhere')
    expect(result.current.refreshOutcome).toBeNull()
    release()
    await pass(10)
    expect(result.current.fromCache).toBe(false)
    expect(descriptions(result.current)).toContain('Added elsewhere')
    expect(result.current.refreshOutcome).toBe('ok')
  })

  it('keeps the copy as the server has it now', async () => {
    await withCopy()
    const before = (stored() as { savedAt: string }).savedAt
    await pass(5)
    open(memorySource(dataset))
    await pass(10)
    expect((stored() as { savedAt: string }).savedAt).not.toBe(before)
  })

  it('reads the month the screens moved to while the server was being read', async () => {
    await withCopy()
    const source = memorySource(dataset)
    const release = stall(source, 'rows')
    const { result } = open(source)
    await pass(10)
    act(() => result.current.viewMonth!(months[0]!))
    release()
    await pass(20)
    expect(result.current.fromCache).toBe(false)
    expect(result.current.model!.dataset.transactions.some((t) => t.budgetMonth === months[0])).toBe(true)
  })
})

describe('a receipt list the copy holds', () => {
  const row = dataset.transactions.find((t) => t.budgetMonth === newest)!
  const withReceipt = (id: number) => ({ ...dataset, attachments: [makeAttachment({ id, transactionId: row.id })] })
  const listed = (data: ReturnType<typeof useLedgerData>) =>
    data.model!.dataset.attachments.filter((a) => a.transactionId === row.id).map((a) => a.id)
  const keptList = () =>
    (stored() as { ledger: { receipts: Array<[number, Array<{ id: number }>]> } }).ledger.receipts.flatMap(([, list]) =>
      list.map((a) => a.id),
    )

  /** The device listed the row's one receipt while online and kept the list, as opening the row and refreshing does. */
  async function withCopyOfReceipt() {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const source = memorySource(withReceipt(7001))
    const hook = renderHook(() => useLedgerData(source, { owner: OWNER }))
    await pass(50)
    act(() => hook.result.current.model!.ensureReceipts!([row.id]))
    await pass(10)
    act(() => hook.result.current.reload())
    await pass(1000)
    expect(keptList()).toEqual([7001])
    hook.unmount()
  }

  /** The receipt was deleted on another device and another added: the row still has one, and the ledger has moved. */
  function swappedElsewhere() {
    const source = memorySource(withReceipt(7002))
    source.move()
    return source
  }

  it.each(['at the start', 'once the server has named the owner'])(
    'is not kept as current when the ledger has moved, though the row has as many receipts: read %s',
    async (when) => {
      await withCopyOfReceipt()
      const source = swappedElsewhere()
      const later = when !== 'at the start'
      const hook = open(source, {
        owner: OWNER,
        ...(later ? { standIn: { confirm: () => Promise.resolve(true) } } : {}),
      })
      await pass(10)
      if (later) {
        expect(listed(hook.result.current)).toEqual([7001])
        hook.rerender({ owner: OWNER })
        await pass(10)
      }
      expect(hook.result.current.fromCache).toBe(false)
      expect(listed(hook.result.current)).toEqual([])
      expect(keptList()).toEqual([])

      act(() => hook.result.current.model!.ensureReceipts!([row.id]))
      await pass(10)
      expect(listed(hook.result.current)).toEqual([7002])
    },
  )

  it('is kept, and not read again, when the ledger is as the copy has it', async () => {
    await withCopyOfReceipt()
    const source = memorySource(withReceipt(7001))
    const { result } = open(source)
    await pass(10)
    expect(result.current.fromCache).toBe(false)
    expect(listed(result.current)).toEqual([7001])
    act(() => result.current.model!.ensureReceipts!([row.id]))
    await pass(10)
    expect(source.calls.filter((call) => call.startsWith('receipts'))).toEqual([])
  })
})

describe('with a saved copy, nothing can be written until the server’s rows are in', () => {
  const rename = (d: typeof dataset) => ({
    ...d,
    transactions: d.transactions.map((t, i) => (i === 0 ? { ...t, description: 'Written on a copy' } : t)),
  })

  it.each(EACH_PART)(
    'refuses a write while the %s are still on their way, and takes it once they are in',
    async (part) => {
      await withCopy()
      const source = memorySource(dataset)
      const release = stall(source, part)
      const { result } = open(source)
      await pass(10)
      expect(result.current.fromCache).toBe(true)

      act(() => result.current.applyPatch(rename))
      await pass(10)
      expect(descriptions(result.current)).not.toContain('Written on a copy')

      release()
      await pass(10)
      expect(result.current.fromCache).toBe(false)
      act(() => result.current.applyPatch(rename))
      await pass(10)
      expect(descriptions(result.current)).toContain('Written on a copy')
    },
  )
})

describe.each(EACH_PART)('when the %s do not answer', (part) => {
  it('with a copy: stays on it, says so once the limit has passed, and takes the answer when it comes', async () => {
    await withCopy()
    const source = memorySource(dataset)
    const release = stall(source, part)
    const { result } = open(source)

    await pass(LEDGER_ANSWER_MS - SETTLE_MS)
    expect(result.current.status).toBe('ready')
    expect(result.current.catchingUp).toBe(true)

    await pass(2 * SETTLE_MS)
    expect(result.current.status).toBe('ready')
    expect(result.current.fromCache).toBe(true)
    expect(result.current.catchingUp).toBe(false)

    release()
    await pass(10)
    expect(result.current.fromCache).toBe(false)
  })

  it('with no copy: the loading screen stays until the limit, then offers to try again, and still opens on a late answer', async () => {
    await withoutCopy()
    const source = memorySource(dataset)
    const release = stall(source, part)
    const { result } = open(source)

    await pass(LEDGER_ANSWER_MS - SETTLE_MS)
    expect(result.current.status).toBe('loading')

    await pass(2 * SETTLE_MS)
    expect(result.current.status).toBe('error')
    expect(result.current.error).toBe("Can't reach the server")

    release()
    await pass(10)
    expect(result.current.status).toBe('ready')
    expect(result.current.fromCache).toBe(false)
    expect(stored()).toBeDefined()
  })
})

describe.each(EACH_PART)('when the %s fail', (part) => {
  const failures = [
    ['the network', new TypeError('Load failed')],
    ['a 503', new ApiError('Access is not set up', 503)],
    ['a 500', new ApiError('Request failed (500)', 500)],
  ] as const

  it.each(failures)('with a copy and %s: stays on the copy, which is kept, and says so at once', async (_, error) => {
    await withCopy()
    const source = memorySource(dataset)
    failWith(source, part, error)
    const onRefused = vi.fn()
    const { result } = open(source, { owner: OWNER, onRefused })
    await pass(10)

    expect(result.current.status).toBe('ready')
    expect(result.current.fromCache).toBe(true)
    expect(result.current.catchingUp).toBe(false)
    expect(storedKeys()).toEqual([`ledger:${OWNER}`])
    expect(onRefused).not.toHaveBeenCalled()
  })

  it.each(failures)('with no copy and %s: says what went wrong', async (_, error) => {
    await withoutCopy()
    const source = memorySource(dataset)
    failWith(source, part, error)
    const { result } = open(source)
    await pass(10)

    expect(result.current.status).toBe('error')
    expect(result.current.error).toBe(error.message)
  })
})

describe.each(EACH_PART)('when the %s are refused', (part) => {
  it.each([401, 403])(
    'with a copy and a %i: takes the copy off the screen and off the device, and says who to ask',
    async (status) => {
      await withCopy()
      const source = memorySource(dataset)
      failWith(source, part, new ApiError('Not allowed', status))
      const onRefused = vi.fn()
      const { result } = open(source, { owner: OWNER, onRefused })
      await pass(10)

      expect(result.current.status).toBe('error')
      expect(result.current.model).toBeUndefined()
      expect(result.current.error).toBe('Not allowed')
      expect(storedKeys()).toEqual([])
      expect(onRefused).toHaveBeenCalledTimes(1)
    },
  )

  it.each([401, 403])('with no copy and a %i: opens nothing', async (status) => {
    await withoutCopy()
    const source = memorySource(dataset)
    failWith(source, part, new ApiError('Not allowed', status))
    const onRefused = vi.fn()
    const { result } = open(source, { owner: OWNER, onRefused })
    await pass(10)

    expect(result.current.status).toBe('error')
    expect(onRefused).toHaveBeenCalledTimes(1)
  })
})

/** Every read of `part` takes `ms` of the clock. Returns how many were asked for, counted as they are asked. */
function slowBy(
  source: TestSource,
  part: Part,
  ms: number,
) {
  const read = source[PARTS[part]].bind(source) as (...args: unknown[]) => Promise<unknown>
  const asked = vi.fn((...args: unknown[]) =>
    new Promise((resolve) => setTimeout(resolve, ms)).then(() => read(...args)),
  )
  Object.assign(source, { [PARTS[part]]: asked })
  return asked
}

describe('Try again, after a start with no copy did not open', () => {
  it.each(EACH_PART)(
    'waits again for the %s already on their way: the loading screen shows, and their answer opens the app',
    async (part) => {
      await withoutCopy()
      const source = memorySource(dataset)
      const asked = slowBy(source, part, 3 * LEDGER_ANSWER_MS)
      const { result } = open(source)
      await pass(LEDGER_ANSWER_MS + SETTLE_MS)
      expect(result.current.status).toBe('error')
      const before = asked.mock.calls.length

      act(() => result.current.reload())
      expect(result.current.status).toBe('loading')
      expect(result.current.error).toBeUndefined()
      await pass(LEDGER_ANSWER_MS - 2 * SETTLE_MS)
      expect(result.current.status).toBe('loading')
      await pass(3 * SETTLE_MS)
      expect(result.current.status).toBe('error')
      expect(result.current.error).toBe("Can't reach the server")
      expect(asked).toHaveBeenCalledTimes(before)

      await pass(LEDGER_ANSWER_MS)
      expect(result.current.status).toBe('ready')
      expect(result.current.fromCache).toBe(false)
      expect(source.calls.filter((call) => call === 'reference')).toHaveLength(1)
    },
  )

  it.each([true, false])(
    'a reference that takes 11 seconds opens the app at 11 seconds, Try again pressed whenever offered: %s',
    async (pressed) => {
      const TAKES_MS = 11_000
      await withoutCopy()
      const source = memorySource(dataset)
      const asked = slowBy(source, 'reference', TAKES_MS)
      const { result } = open(source)
      for (let at = 0; at < TAKES_MS - 200; at += 100) {
        await pass(100)
        if (pressed && result.current.status === 'error') act(() => result.current.reload())
      }
      expect(result.current.status).not.toBe('ready')
      await pass(300)
      expect(result.current.status).toBe('ready')
      expect(asked).toHaveBeenCalledTimes(1)
    },
  )

  const failures = [
    ['the network', new TypeError('Load failed')],
    ['a 500', new ApiError('Request failed (500)', 500)],
  ] as const

  it.each(failures)('after %s reads again, with the loading screen until it answers', async (_, error) => {
    await withoutCopy()
    const source = memorySource(dataset)
    const read = source.readReferencePart.bind(source)
    failWith(source, 'reference', error)
    const { result } = open(source)
    await pass(10)
    expect(result.current.status).toBe('error')

    const failing = slowBy(source, 'reference', 500)
    failing.mockImplementation(() => new Promise((_resolve, reject) => setTimeout(() => reject(error), 500)))
    act(() => result.current.reload())
    expect(result.current.status).toBe('loading')
    await pass(400)
    expect(result.current.status).toBe('loading')
    await pass(200)
    expect(result.current.status).toBe('error')
    expect(result.current.error).toBe(error.message)

    source.readReferencePart = read
    act(() => result.current.reload())
    expect(result.current.status).toBe('loading')
    await pass(10)
    expect(result.current.status).toBe('ready')
  })
})

describe('a refresh while the start’s read behind the copy is still on its way', () => {
  it('waits for that read, which is the soonest answer, and reads the ledger once', async () => {
    await withCopy()
    const source = memorySource(dataset)
    const asked = slowBy(source, 'reference', LEDGER_ANSWER_MS + 3000)
    const { result } = open(source)
    await pass(LEDGER_ANSWER_MS + SETTLE_MS)
    expect(result.current.fromCache).toBe(true)
    expect(result.current.catchingUp).toBe(false)

    act(() => result.current.reload())
    expect(result.current.refreshing).toBe(true)
    await pass(3000)
    expect(result.current.fromCache).toBe(false)
    await pass(1000)
    expect(result.current.refreshing).toBe(false)
    expect(result.current.refreshOutcome).toBe('ok')
    expect(asked).toHaveBeenCalledTimes(1)
  })

  it('reads again when that read fails', async () => {
    await withCopy()
    const source = memorySource(dataset)
    const read = source.readReferencePart.bind(source)
    const asked = slowBy(source, 'reference', LEDGER_ANSWER_MS + 3000)
    asked.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) =>
          setTimeout(() => reject(new TypeError('Load failed')), LEDGER_ANSWER_MS + 3000),
        ),
    )
    asked.mockImplementation(() => read())
    const { result } = open(source)
    await pass(LEDGER_ANSWER_MS + SETTLE_MS)

    act(() => result.current.reload())
    await pass(4000)
    expect(result.current.fromCache).toBe(false)
    expect(result.current.refreshOutcome).toBe('ok')
    expect(asked).toHaveBeenCalledTimes(2)
  })
})

describe('a start that has been stopped', () => {
  it('draws nothing when its read answers: the screen is the next start’s', async () => {
    await withoutCopy()
    const source = memorySource(dataset)
    const read = source.readReferencePart.bind(source)
    const release = stall(source, 'reference')
    const hook = open(source)
    await pass(10)
    expect(hook.result.current.status).toBe('loading')

    // The owner changes under the same session, which stops the first start; the second one's read fails.
    source.readReferencePart = () => Promise.reject(new ApiError('Request failed (500)', 500))
    hook.rerender({ owner: OTHER })
    await pass(10)
    expect(hook.result.current.status).toBe('error')

    source.readReferencePart = read
    release()
    await pass(10)
    expect(hook.result.current.status).toBe('error')
    expect(hook.result.current.error).toBe('Request failed (500)')
  })
})

describe('a copy that is someone else’s', () => {
  it('is never shown, and is removed when the app opens for the person signed in', async () => {
    await withCopy(OTHER)
    const source = memorySource(dataset)
    const release = stall(source, 'reference')
    const { result } = open(source)
    await pass(LEDGER_ANSWER_MS - SETTLE_MS)

    expect(result.current.status).toBe('loading')
    expect(result.current.model).toBeUndefined()
    expect(storedKeys()).toEqual([])

    release()
    await pass(10)
    expect(storedKeys()).toEqual([`ledger:${OWNER}`])
  })

  it('is not what a server that does not answer falls back on', async () => {
    await withCopy(OTHER)
    const source = memorySource(dataset)
    failWith(source, 'reference', new TypeError('Load failed'))
    const { result } = open(source)
    await pass(10)
    expect(result.current.status).toBe('error')
    expect(result.current.model).toBeUndefined()
  })
})

describe('while the server has not said who is signed in', () => {
  it('shows the copy and reads nothing, and says the server could not be reached', async () => {
    await withCopy()
    const source = memorySource(dataset)
    const { result } = open(source, { owner: OWNER, standIn: { confirm: () => Promise.resolve(false) } })
    await pass(LEDGER_ANSWER_MS * 2)

    expect(result.current.status).toBe('ready')
    expect(result.current.fromCache).toBe(true)
    expect(result.current.catchingUp).toBe(false)
    expect(source.calls).toEqual([])
  })

  it('reads the ledger once the server names the owner, with the notice staying until it has', async () => {
    await withCopy()
    const source = memorySource(dataset)
    const release = stall(source, 'reference')
    const { result, rerender } = open(source, { owner: OWNER, standIn: { confirm: () => Promise.resolve(false) } })
    await pass(10)
    expect(source.calls).toEqual([])

    rerender({ owner: OWNER })
    await pass(10)
    expect(result.current.fromCache).toBe(true)
    expect(result.current.catchingUp).toBe(false)

    release()
    await pass(10)
    expect(result.current.fromCache).toBe(false)
  })

  describe('because their sign-in had ended', () => {
    const ended = (confirm = () => Promise.resolve(false)): LedgerDataOptions => ({
      owner: OWNER,
      standIn: { confirm, signInEnded: true },
    })
    /** The copy of someone whose sign-in has ended, and every way it has been drawn since they were named again. */
    async function openEnded(source: TestSource) {
      await withCopy()
      const drawn: string[] = []
      const hook = renderHook(
        (props: LedgerDataOptions) => {
          const data = useLedgerData(source, props)
          // Once drawn, and not while rendering: React throws away a rendering that changes its own state.
          useLayoutEffect(() => void drawn.push(data.fromCache ? (data.catchingUp ? 'copy, reading' : 'copy') : 'live'))
          return data
        },
        { initialProps: ended() },
      )
      await pass(10)
      expect(hook.result.current.catchingUp).toBe(false)
      drawn.length = 0
      return { hook, drawn }
    }

    it('once they are named again never says that the server could not be reached, not for a frame', async () => {
      const source = memorySource(dataset)
      const release = stall(source, 'reference')
      const { hook, drawn } = await openEnded(source)
      hook.rerender({ owner: OWNER })
      await pass(LEDGER_ANSWER_MS - 100)
      expect([...new Set(drawn)]).toEqual(['copy, reading'])
      release()
      await pass(10)
      expect([...new Set(drawn)]).toEqual(['copy, reading', 'live'])
    })

    it.each([
      ['a read that fails', (source: TestSource) => failWith(source, 'reference', new Error('down')), 10],
      ['one that has had its time', (source: TestSource) => void stall(source, 'reference'), LEDGER_ANSWER_MS + 10],
    ])('says it after %s', async (_, breaks, ms) => {
      const source = memorySource(dataset)
      breaks(source)
      const { hook } = await openEnded(source)
      hook.rerender({ owner: OWNER })
      await pass(ms)
      expect(hook.result.current.fromCache).toBe(true)
      expect(hook.result.current.catchingUp).toBe(false)
    })

    it('says it with no network to read over, once there is one', async () => {
      const { hook } = await openEnded(memorySource(dataset))
      setOnline(false)
      hook.rerender({ owner: OWNER })
      await pass(10)
      expect(hook.result.current.fromCache).toBe(true)
      expect(hook.result.current.catchingUp).toBe(false)
    })

    it('says it after a refresh that names them and then fails', async () => {
      const source = memorySource(dataset)
      failWith(source, 'reference', new Error('down'))
      const { hook, drawn } = await openEnded(source)
      const named = vi.fn(() => {
        hook.rerender({ owner: OWNER })
        return Promise.resolve(true)
      })
      hook.rerender(ended(named))
      drawn.length = 0
      act(() => hook.result.current.reload())
      await pass(500)
      expect(hook.result.current.catchingUp).toBe(true)
      await pass(1000)
      expect(hook.result.current.refreshOutcome).toBe('fail')
      expect(hook.result.current.catchingUp).toBe(false)
    })
  })

  it('named before the copy has been handed over: the copy is shown first and the ledger is read once, behind it', async () => {
    await withCopy()
    const drawn: string[] = []
    const source = memorySource(dataset)
    const unconfirmed: LedgerDataOptions = { owner: OWNER, standIn: { confirm: () => Promise.resolve(true) } }
    const hook = renderHook(
      (props: LedgerDataOptions) => {
        const data = useLedgerData(source, props)
        if (data.status !== 'loading')
          drawn.push(data.status === 'ready' ? (data.fromCache ? 'copy' : 'live') : 'error')
        return data
      },
      { initialProps: unconfirmed },
    )
    hook.rerender({ owner: OWNER })
    await pass(20)
    expect([...new Set(drawn)]).toEqual(['copy', 'live'])
    expect(source.calls.filter((call) => call === 'reference')).toHaveLength(1)
  })

  it('a refresh asks the server first, and reads nothing when it does not name the owner', async () => {
    await withCopy()
    const source = memorySource(dataset)
    const confirm = vi.fn(() => Promise.resolve(false))
    const { result } = open(source, { owner: OWNER, standIn: { confirm } })
    await pass(10)

    act(() => result.current.reload())
    await pass(1000)
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(result.current.refreshOutcome).toBe('fail')
    expect(result.current.fromCache).toBe(true)
    expect(source.calls).toEqual([])
  })

  it('a refresh reads the ledger once, when the server names the owner', async () => {
    await withCopy()
    const source = memorySource(dataset)
    let props: LedgerDataOptions = { owner: OWNER }
    const hook = open(source, { owner: OWNER, standIn: { confirm: () => Promise.resolve(true) } })
    // The gate takes the stand-in away in the same turn as it answers the refresh.
    const confirm = vi.fn(() => {
      hook.rerender(props)
      return Promise.resolve(true)
    })
    props = { owner: OWNER }
    hook.rerender({ owner: OWNER, standIn: { confirm } })
    await pass(10)

    act(() => hook.result.current.reload())
    await pass(1000)
    expect(hook.result.current.fromCache).toBe(false)
    expect(hook.result.current.refreshOutcome).toBe('ok')
    expect(source.calls.filter((call) => call === 'reference')).toHaveLength(1)
  })

  it('with a copy this build cannot open: says the server cannot be reached, and opens once it names the owner', async () => {
    await withCopy()
    Object.assign(stored() as object, { format: -1 })
    const source = memorySource(dataset)
    const { result, rerender } = open(source, { owner: OWNER, standIn: { confirm: () => Promise.resolve(false) } })
    await pass(10)
    expect(result.current.status).toBe('error')
    expect(result.current.error).toBe("Can't reach the server")

    rerender({ owner: OWNER })
    await pass(10)
    expect(result.current.status).toBe('ready')
    expect(result.current.fromCache).toBe(false)
  })
})

describe('what a start reads', () => {
  const sumsRead = (source: TestSource) => source.calls.filter((call) => call.startsWith('cube:'))
  /** The months a start holds as rows are the newest, so the sums of all months end in the newest and the rest do not. */
  const endInNewest = (calls: string[]) => calls.some((call) => call.endsWith(`..${newest}`))

  it.each([
    ['with no copy, no sums of the months it reads as rows', withoutCopy, false],
    ['with a copy, the sums of every month, as a refresh does', withCopy, true],
  ])('is, %s', async (_, device, all) => {
    await device()
    const source = memorySource(dataset)
    open(source)
    await pass(SETTLE_MS)
    expect(sumsRead(source)).not.toHaveLength(0)
    expect(endInNewest(sumsRead(source))).toBe(all)
  })
})

describe('a read that was not sent, since another tab was signing someone in', () => {
  /** `part` is not sent the first time it is read, and is after that. */
  function notSentOnce(
    source: TestSource,
    part: Part,
  ) {
    const read = source[PARTS[part]].bind(source) as (...args: unknown[]) => Promise<unknown>
    const once = vi.fn(read).mockRejectedValueOnce(new SignInWantedError())
    Object.assign(source, { [PARTS[part]]: once })
  }
  /** The gate's answer to who is signed in, given when the test says. */
  function gate() {
    let say = (_named: boolean) => undefined as void
    const confirm = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          say = resolve
        }),
    )
    return { confirm, say: (named: boolean) => say(named) }
  }

  it.each(['reference', 'rows'] as const)(
    'with no copy and the %s not sent: waits, and opens once the owner is named',
    async (part) => {
      await withoutCopy()
      const source = memorySource(dataset)
      notSentOnce(source, part)
      const { confirm, say } = gate()
      const { result } = open(source, { owner: OWNER, confirm })
      await pass(10)
      expect(result.current.status).toBe('loading')
      say(true)
      await pass(10)
      expect(result.current.status).toBe('ready')
      expect(confirm).toHaveBeenCalledTimes(1)
    },
  )

  it.each(EACH_PART)('with a copy and the %s not sent: stays on it, still reading, and then is live', async (part) => {
    await withCopy()
    const source = memorySource(dataset)
    notSentOnce(source, part)
    const { confirm, say } = gate()
    const { result } = open(source, { owner: OWNER, confirm })
    await pass(10)
    expect(result.current).toMatchObject({ status: 'ready', fromCache: true, catchingUp: true })
    say(true)
    await pass(10)
    expect(result.current.fromCache).toBe(false)
    expect(result.current.catchingUp).toBeUndefined()
  })

  it('gives the read that follows a wait of its own', async () => {
    await withoutCopy()
    const source = memorySource(dataset)
    notSentOnce(source, 'reference')
    const release = stall(source, 'rows')
    const { confirm, say } = gate()
    const { result } = open(source, { owner: OWNER, confirm })
    await pass(LEDGER_ANSWER_MS - 100)
    say(true)
    await pass(LEDGER_ANSWER_MS - 100)
    expect(result.current.status).toBe('loading')
    release()
    await pass(10)
    expect(result.current.status).toBe('ready')
  })

  it('a refresh meanwhile asks in its place, and reads the ledger', async () => {
    await withCopy()
    const source = memorySource(dataset)
    notSentOnce(source, 'reference')
    const { confirm, say } = gate()
    const { result } = open(source, { owner: OWNER, confirm })
    await pass(10)
    // The gate answers one question at a time: the refresh's takes the place of the start's.
    const sayToStart = say
    sayToStart(false)
    act(() => result.current.reload())
    say(true)
    await pass(1000)
    expect(result.current).toMatchObject({ fromCache: false, refreshOutcome: 'ok' })
  })

  describe('each time, though the server names the owner each time', () => {
    /** After a millisecond, so that a start that never stops asking fails the test and does not hang it. */
    const named = () => new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 1))

    async function neverSent() {
      const source = memorySource(dataset)
      failWith(source, 'reference', new SignInWantedError())
      const confirm = vi.fn(named)
      const onRefused = vi.fn()
      const { result } = open(source, { owner: OWNER, confirm, onRefused })
      await pass(SETTLE_MS)
      return { result, confirm, onRefused }
    }

    it.each([
      [0, 1],
      [250, 2],
      [750, 3],
      [1750, 4],
      [60_000, 4],
    ])('has asked who it is, %i ms after the first refusal, %i times', async (ms, times) => {
      await withoutCopy()
      const { confirm } = await neverSent()
      await pass(ms)
      expect(confirm).toHaveBeenCalledTimes(times)
    })

    it.each([
      ['with no copy', withoutCopy, { status: 'error', error: 'Not authenticated' }],
      ['with a copy', withCopy, { status: 'ready', fromCache: true, catchingUp: false }],
    ])('ends as a refusal does, %s', async (_, device, end) => {
      await device()
      const { result, onRefused } = await neverSent()
      await pass(LEDGER_ANSWER_MS / 2)
      expect(result.current).toMatchObject(end)
      expect(onRefused).toHaveBeenCalledTimes(1)
    })

    it('asks nothing more once the app has gone, between two times', async () => {
      await withoutCopy()
      const source = memorySource(dataset)
      failWith(source, 'reference', new SignInWantedError())
      const confirm = vi.fn(named)
      const { unmount } = open(source, { owner: OWNER, confirm })
      await pass(SETTLE_MS)
      unmount()
      await pass(LEDGER_ANSWER_MS)
      expect(confirm).toHaveBeenCalledTimes(1)
    })
  })

  it('reads nothing more once the app has gone', async () => {
    await withoutCopy()
    const source = memorySource(dataset)
    notSentOnce(source, 'reference')
    const { confirm, say } = gate()
    const { unmount } = open(source, { owner: OWNER, confirm })
    await pass(10)
    unmount()
    say(true)
    await pass(10)
    expect(source.calls).toEqual([])
  })

  it('asks nothing when the app had gone before: the question of the start that follows would be lost', async () => {
    await withoutCopy()
    const source = memorySource(dataset)
    notSentOnce(source, 'reference')
    const release = stall(source, 'reference')
    const { confirm } = gate()
    const { unmount } = open(source, { owner: OWNER, confirm })
    await pass(10)
    unmount()
    release()
    await pass(10)
    expect(confirm).not.toHaveBeenCalled()
  })

  it.each([
    ['that the session ran out', new SignInWantedError(true)],
    ['that the person may not', new ApiError('Not allowed', 403)],
  ])('is not one the server answered %s: the gate is told and nothing waits', async (_, error) => {
    await withoutCopy()
    const source = memorySource(dataset)
    failWith(source, 'reference', error)
    const { confirm } = gate()
    const onRefused = vi.fn()
    const { result } = open(source, { owner: OWNER, confirm, onRefused })
    await pass(10)
    expect(result.current.error).toBe(error.message)
    expect(onRefused).toHaveBeenCalledTimes(1)
    expect(confirm).not.toHaveBeenCalled()
  })

  it('is not one at the old address, where only Access asks for a sign-in', async () => {
    await withoutCopy()
    const source = memorySource(dataset)
    failWith(source, 'reference', new SignInWantedError())
    const onRefused = vi.fn()
    const { result } = open(source, { owner: OWNER, onRefused })
    await pass(10)
    expect(result.current.error).toBe('Not authenticated')
    expect(onRefused).toHaveBeenCalledTimes(1)
  })
})

describe('a refresh the server refuses', () => {
  it.each([401, 403])('takes the data off the screen and the copy off the device on a %i', async (status) => {
    await withCopy()
    const source = memorySource(dataset)
    const onRefused = vi.fn()
    const { result } = open(source, { owner: OWNER, onRefused })
    await pass(10)
    expect(result.current.fromCache).toBe(false)

    failWith(source, 'reference', new ApiError('Not allowed', status))
    act(() => result.current.reload())
    await pass(1000)

    expect(result.current.status).toBe('error')
    expect(result.current.model).toBeUndefined()
    expect(storedKeys()).toEqual([])
    expect(onRefused).toHaveBeenCalledTimes(1)
  })

  it.each([new TypeError('Load failed'), new ApiError('Request failed (502)', 502)])(
    'leaves both where they are when the refresh only fails (%s)',
    async (error) => {
      await withCopy()
      const source = memorySource(dataset)
      const onRefused = vi.fn()
      const { result } = open(source, { owner: OWNER, onRefused })
      await pass(10)

      failWith(source, 'reference', error)
      act(() => result.current.reload())
      await pass(1000)

      expect(result.current.status).toBe('ready')
      expect(result.current.refreshOutcome).toBe('fail')
      expect(storedKeys()).toEqual([`ledger:${OWNER}`])
      expect(onRefused).not.toHaveBeenCalled()
    },
  )
})

describe('a store that does not hand the copy over', () => {
  it('does not hold the start up: the server is read after a second', async () => {
    await withCopy()
    fake.hangOpen()
    const source = memorySource(dataset)
    const { result } = open(source)
    await pass(999)
    expect(source.calls).toEqual([])
    await pass(11)
    expect(result.current.status).toBe('ready')
    expect(result.current.fromCache).toBe(false)
  })

  /** Longer than the start waits for it, as a store busy with another tab's transaction can be on a slow phone. */
  const LATE_MS = 1500
  /** Longer than a start that cannot read the server waits for it, as long as the sign-in screen looks for one. */
  const VERY_LATE_MS = 3500
  const ended: LedgerDataOptions = {
    owner: OWNER,
    standIn: { confirm: () => Promise.resolve(false), signInEnded: true },
  }

  it('shows a copy it hands over late once the sign-in has ended, and reads the ledger behind it once named', async () => {
    await withCopy()
    fake.openAfter(LATE_MS)
    const source = memorySource(dataset)
    const release = stall(source, 'reference')
    const { result, rerender } = open(source, ended)
    // The loading screen, not a server it could not reach, while the copy is on its way.
    await pass(1000 + SETTLE_MS)
    expect(result.current.status).toBe('loading')
    expect(result.current.error).toBeUndefined()

    await pass(LATE_MS)
    expect(result.current.status).toBe('ready')
    expect(result.current.error).toBeUndefined()
    expect(result.current.fromCache).toBe(true)
    expect(result.current.catchingUp).toBe(false)
    expect(source.calls).toEqual([])
    await pass(3000)
    expect(result.current.status).toBe('ready')
    expect(result.current.fromCache).toBe(true)

    rerender({ owner: OWNER })
    await pass(10)
    expect(result.current.fromCache).toBe(true)
    release()
    await pass(10)
    expect(result.current.fromCache).toBe(false)
    expect(source.calls.filter((call) => call === 'reference')).toHaveLength(1)
  })

  it('shows a copy it hands over late with no network', async () => {
    await withCopy()
    fake.openAfter(LATE_MS)
    setOnline(false)
    const { result } = open(memorySource(dataset))
    await pass(LATE_MS + SETTLE_MS)
    expect(result.current.status).toBe('ready')
    expect(result.current.error).toBeUndefined()
    expect(result.current.fromCache).toBe(true)
  })

  it('says there is nothing once it has kept the copy for as long as the sign-in screen looks for one', async () => {
    await withCopy()
    fake.hangOpen()
    const { result } = open(memorySource(dataset), ended)
    await pass(3000 - SETTLE_MS)
    expect(result.current.status).toBe('loading')
    await pass(2 * SETTLE_MS)
    expect(result.current.status).toBe('error')
    expect(result.current.error).toBe("Can't reach the server")
  })

  it('says there is nothing as soon as it answers late that it holds no copy', async () => {
    await withoutCopy()
    fake.openAfter(LATE_MS)
    setOnline(false)
    const { result } = open(memorySource(dataset), { owner: OWNER })
    await pass(LATE_MS - SETTLE_MS)
    expect(result.current.status).toBe('loading')
    await pass(2 * SETTLE_MS)
    expect(result.current.status).toBe('error')
    expect(result.current.error).toBe('You are offline and no saved data is available.')
  })

  it('keeps a copy it hands over late when Try again was pressed before it came', async () => {
    await withCopy()
    fake.openAfter(VERY_LATE_MS)
    setOnline(false)
    const { result } = open(memorySource(dataset))
    await pass(3000 + SETTLE_MS)
    expect(result.current.status).toBe('error')
    act(() => result.current.reload())
    // The first start's copy, then past the waits of the second start, and past its own copy.
    for (const ms of [VERY_LATE_MS - 3000, 3000, VERY_LATE_MS - 3000]) {
      await pass(ms)
      expect(result.current.status).toBe('ready')
      expect(result.current.fromCache).toBe(true)
    }
  })

  it('shows the copy once when Try again asked the store for it a second time', async () => {
    await withCopy()
    fake.openAfter(VERY_LATE_MS)
    setOnline(false)
    const { result } = open(memorySource(dataset))
    await pass(3000 + SETTLE_MS)
    act(() => result.current.reload())
    await pass(VERY_LATE_MS - 3000)
    expect(result.current.fromCache).toBe(true)
    const first = result.current.snapshotAt
    expect(first).toBeDefined()

    // The store's second answer is told apart from the first by when it says it was saved.
    const key = `ledger:${OWNER}`
    const snapshots = fake.stores.get('snapshots')!
    snapshots.set(key, { ...(snapshots.get(key) as object), savedAt: '2000-01-01T00:00:00.000Z' })
    // Past the second start's own copy.
    await pass(VERY_LATE_MS)
    expect(result.current.fromCache).toBe(true)
    expect(result.current.snapshotAt).toBe(first)
  })

  it('leaves what a failed read of the server said: a start that read it does not fall back on a copy that comes after', async () => {
    await withCopy()
    fake.openAfter(LATE_MS)
    const source = memorySource(dataset)
    failWith(source, 'reference', new ApiError('Request failed (503)', 503))
    const { result } = open(source)
    await pass(1000 + SETTLE_MS)
    expect(result.current.status).toBe('error')
    await pass(LATE_MS)
    expect(result.current.status).toBe('error')
    expect(result.current.error).toBe('Request failed (503)')
    expect(result.current.fromCache).toBeUndefined()
  })

  it('never puts a copy it hands over late, or that there is none, over the server’s rows or a read of them on its way', async () => {
    for (const answers of [true, false]) {
      await withCopy()
      fake.openAfter(VERY_LATE_MS)
      const source = memorySource(dataset)
      const release = answers ? () => undefined : stall(source, 'reference')
      const { result, rerender, unmount } = open(source, ended)
      await pass(1000 + SETTLE_MS)
      rerender({ owner: OWNER })
      await pass(VERY_LATE_MS)
      expect(result.current.status).toBe(answers ? 'ready' : 'loading')
      expect(result.current.fromCache).toBe(answers ? false : undefined)
      release()
      await pass(10)
      expect(result.current.fromCache).toBe(false)
      unmount()
      fake.openAfter(0)
    }
  })

  it('says nothing once it has been stopped while the copy was on its way', async () => {
    await withCopy()
    fake.openAfter(VERY_LATE_MS)
    const { result, rerender } = open(memorySource(dataset), ended)
    await pass(1000 + SETTLE_MS)
    rerender({ owner: OTHER })
    await pass(VERY_LATE_MS)
    expect(result.current.status).toBe('ready')
    expect(result.current.fromCache).toBe(false)
  })
})

describe('with the browser offline', () => {
  it('shows the copy, says so at once and reads nothing', async () => {
    await withCopy()
    setOnline(false)
    const source = memorySource(dataset)
    const { result } = open(source)
    await pass(LEDGER_ANSWER_MS)
    expect(result.current.fromCache).toBe(true)
    expect(result.current.catchingUp).toBe(false)
    expect(source.calls).toEqual([])
  })

  it('with no copy, says there is nothing saved', async () => {
    await withoutCopy()
    setOnline(false)
    const { result } = open(memorySource(dataset))
    await pass(10)
    expect(result.current.status).toBe('error')
    expect(result.current.error).toBe('You are offline and no saved data is available.')
  })
})
