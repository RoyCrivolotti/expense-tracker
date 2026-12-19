// @vitest-environment jsdom
/**
 * The 7 days of a computer, at each side of every limit and with the clock moved both ways. The time is always given, so
 * nothing here waits or goes by the machine's clock.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { noteAccountHere } from './accountHere'
import {
  USE_NOTED_MS,
  countsDays,
  forgetDays,
  isCopyUnused,
  isUnused,
  isUseDue,
  noteNamed,
  noteNobodyHere,
  noteSignedIn,
  noteUsedUnasked,
  takeNobodyHere,
  untilSurelyUnused,
} from './unusedDays'

const ANA = 'u1041'
const BEN = 'u1042'
const KEY = 'keel:last-used'
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const T0 = Date.parse('2026-03-02T09:00:00.000Z')
const LIMIT = T0 + 7 * DAY

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  noteAccountHere(ANA)
})

describe('on a computer', () => {
  beforeEach(() => noteNamed(ANA, 7, T0))

  it.each([
    ['at once', T0, false],
    ['just under 7 days later', LIMIT - 1, false],
    ['7 days later', LIMIT, true],
    ['a year later', T0 + 365 * DAY, true],
    ['with the clock set back a minute', T0 - 60_000, false],
    ['with the clock set back a year', T0 - 365 * DAY, false],
  ])('%s, unused is %s', (_, now, unused) => {
    expect(isUnused(ANA, now)).toBe(unused)
    expect(isCopyUnused({ owner: ANA }, now)).toBe(unused)
  })

  it('counts for nobody else, nor for nobody', () => {
    expect(isUnused(BEN, LIMIT)).toBe(false)
    expect(isCopyUnused({ owner: BEN }, LIMIT)).toBe(false)
    expect(countsDays(BEN)).toBe(false)
    expect(isUnused(null, LIMIT)).toBe(false)
    expect(untilSurelyUnused(BEN, LIMIT)).toBeNull()
    expect(isUseDue(BEN, LIMIT)).toBe(false)
  })

  it('a use with no server to ask starts the days again while they run, and never once they have passed', () => {
    noteUsedUnasked(LIMIT - 1)
    expect(isUnused(ANA, LIMIT - 1 + 7 * DAY - 1)).toBe(false)
    expect(isUnused(ANA, LIMIT - 1 + 7 * DAY)).toBe(true)
    noteUsedUnasked(LIMIT - 1 + 7 * DAY)
    expect(isUnused(ANA, LIMIT - 1 + 7 * DAY)).toBe(true)
  })

  it('only the server starts them again after that: its word on the person, or that they have signed in', () => {
    noteNamed(ANA, 7, LIMIT + DAY)
    expect(isUnused(ANA, LIMIT + DAY)).toBe(false)
    noteSignedIn(ANA, LIMIT + 30 * DAY)
    expect(isUnused(ANA, LIMIT + 30 * DAY)).toBe(false)
  })

  it('a clock that was ahead when the app was last used is put right by the next use', () => {
    noteNamed(ANA, 7, T0 + 3650 * DAY)
    expect(isUnused(ANA, T0)).toBe(false)
    expect(isUseDue(ANA, T0)).toBe(true)
    noteUsedUnasked(T0)
    expect(isUnused(ANA, LIMIT)).toBe(true)
  })

  it('asks the server again for a use an hour after the last, and not before', () => {
    expect(isUseDue(ANA, T0)).toBe(false)
    expect(isUseDue(ANA, T0 + USE_NOTED_MS - 1)).toBe(false)
    expect(isUseDue(ANA, T0 + USE_NOTED_MS)).toBe(true)
    expect(isUseDue(ANA, T0 - 1)).toBe(true)
  })

  it('with nobody there waits out the hour the server adds to its own limit', () => {
    expect(untilSurelyUnused(ANA, T0)).toBe(7 * DAY + HOUR)
    expect(untilSurelyUnused(ANA, LIMIT)).toBe(HOUR)
    expect(untilSurelyUnused(ANA, LIMIT + HOUR - 1)).toBe(1)
    expect(untilSurelyUnused(ANA, LIMIT + HOUR)).toBe(0)
    expect(untilSurelyUnused(ANA, LIMIT + 90 * DAY)).toBe(0)
  })

  it('a page that loads itself again tells the next one, once, when nobody has used it for an hour', () => {
    noteNobodyHere(T0 + HOUR - 1)
    expect(takeNobodyHere()).toBe(false)
    noteNobodyHere(T0 + HOUR)
    expect(takeNobodyHere()).toBe(true)
    expect(takeNobodyHere()).toBe(false)
  })

  it('a note that cannot be read counts as long ago', () => {
    localStorage.setItem(KEY, `soon ${ANA}`)
    expect(isUnused(ANA, T0)).toBe(true)
    expect(untilSurelyUnused(ANA, T0)).toBe(0)
  })

  it('is over with the session, and when the next one is a phone’s', () => {
    forgetDays()
    expect(isUnused(ANA, LIMIT)).toBe(false)
    noteNamed(ANA, 7, T0)
    noteNamed(ANA, 60, T0)
    expect(localStorage.getItem(KEY)).toBeNull()
  })
})

describe('a copy whose browser has lost the note', () => {
  const copy = { owner: ANA, unusedDays: 7, savedAt: new Date(T0).toISOString() }
  it.each<[string, string | null]>([
    ['of the days', ANA],
    ['of who was signed in too', null],
  ])('%s goes by when it was saved', (_, account) => {
    noteAccountHere(account)
    expect(isCopyUnused(copy, LIMIT - 1)).toBe(false)
    expect(isCopyUnused(copy, LIMIT)).toBe(true)
    expect(isCopyUnused({ ...copy, savedAt: undefined }, T0)).toBe(true)
  })

  it('goes by the note while there is one', () => {
    noteNamed(ANA, 7, LIMIT - DAY)
    expect(isCopyUnused(copy, LIMIT)).toBe(false)
  })

  it('that says nothing of days is a phone’s, and stays', () => {
    expect(isCopyUnused({ owner: ANA, savedAt: copy.savedAt }, T0 + 3650 * DAY)).toBe(false)
  })
})

describe('on a phone', () => {
  it.each([60, undefined])('with %s days of the server’s, none are counted here', (idleDays) => {
    noteNamed(ANA, idleDays, T0)
    noteUsedUnasked(T0)
    noteSignedIn(ANA, T0)
    expect(localStorage.getItem(KEY)).toBeNull()
    expect(isUnused(ANA, T0 + 61 * DAY)).toBe(false)
    expect(untilSurelyUnused(ANA, T0 + 61 * DAY)).toBeNull()
  })
})

describe('at the old address', () => {
  it('reads and writes nothing, even where a note is there', () => {
    noteAccountHere(null)
    localStorage.setItem(KEY, `${T0} ${ANA}`)
    const read = vi.spyOn(Storage.prototype, 'getItem')
    const written = vi.spyOn(Storage.prototype, 'setItem')
    noteUsedUnasked(T0)
    noteNobodyHere(LIMIT)
    expect(takeNobodyHere()).toBe(false)
    expect(read).not.toHaveBeenCalledWith('keel:nobody-here')
    for (const now of [T0, LIMIT, LIMIT + 365 * DAY]) {
      expect(isUnused(ANA, now)).toBe(false)
      expect(isCopyUnused({ owner: ANA, savedAt: new Date(T0).toISOString() }, now)).toBe(false)
      expect(isUseDue(ANA, now)).toBe(false)
    }
    expect(read.mock.calls.map(([key]) => key)).not.toContain(KEY)
    expect(written).not.toHaveBeenCalled()
    vi.restoreAllMocks()
  })
})

it('stops nothing in a browser that refuses storage', () => {
  const refuses = () => {
    throw new Error('blocked')
  }
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(refuses)
  noteNamed(ANA, 7, T0)
  vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(refuses)
  forgetDays()
  const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation((key) => (key === KEY ? refuses() : ANA))
  expect(isUnused(ANA, LIMIT)).toBe(false)
  read.mockImplementation((key) => {
    if (key === KEY) return `${T0} ${ANA}`
    return key === 'keel:account' ? ANA : refuses()
  })
  noteNobodyHere(LIMIT)
  expect(takeNobodyHere()).toBe(false)
  vi.restoreAllMocks()
})
