/**
 * Two tabs of one browser signing in at the same moment: this one has begun to read its ledger when the other starts to
 * finish its own sign-in, and until that is over nothing may be read here. However it ends, this tab goes on by itself
 * and never says that the person is not signed in.
 */
import { act, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hasChangedHands, noteAccountHere, noteSignInOver, noteSigningIn } from '#src/data/accountHere.ts'
import { ACCESS_ANSWER_MS, LEDGER_ANSWER_MS, NO_ANSWER, SIGN_IN_ANSWER_MS } from '#src/data/answerLimits.ts'
import { SignInWantedError } from '#src/data/apiClient.ts'
import type { MonthRange } from '#src/domain/data/ledgerParts.ts'
import { type AppSource, appSource } from '#src/testing/appSource.ts'
import {
  ANA,
  BEN,
  canAdd,
  down,
  ended,
  installServer,
  ledgerOf,
  loadedAgain,
  mark,
  openGate,
  pass,
  savedKeys,
  sessionAnswer,
  shows,
  silent,
  visit,
} from '#src/testing/gateHarness.tsx'

const server = installServer()
beforeEach(() => sessionStorage.clear())
afterEach(() => void vi.restoreAllMocks())

const REFUSED = /Not authenticated/
let everRefused = false
const words = new MutationObserver(() => {
  everRefused ||= shows(REFUSED)
})
beforeEach(() => {
  everRefused = false
  words.observe(document.body, { childList: true, subtree: true, characterData: true })
})
afterEach(() => words.disconnect())

/** Another tab changes what the tabs share, and this one is told. What that tab keeps for itself is not here. */
const otherTab = (change: () => void) =>
  act(() => {
    change()
    sessionStorage.clear()
    window.dispatchEvent(new StorageEvent('storage', {}))
  })

/** The clock of the timers and the one the marks are written by, moved together. */
async function later(ms: number) {
  const now = Date.now()
  vi.spyOn(Date, 'now').mockReturnValue(now + ms)
  await pass(ms)
}

const sendable = () => (hasChangedHands() ? Promise.reject(new SignInWantedError()) : Promise.resolve())

/** As every request of the app, a read is not sent while the session may be someone else's (`send`). */
function guarded(): AppSource {
  const source = appSource(ledgerOf(ANA))
  const reference = source.readReferencePart.bind(source)
  const months = source.readMonthsPart.bind(source)
  const cube = source.readCubePart.bind(source)
  return Object.assign(source, {
    readReferencePart: () => sendable().then(reference),
    readMonthsPart: (range: MonthRange) => sendable().then(() => months(range)),
    readCubePart: (range: MonthRange) => sendable().then(() => cube(range)),
  })
}

/** This tab is open for Ana and has the first answer of her ledger when the other begins to finish its sign-in. */
async function heldBack() {
  const source = guarded()
  const read = source.readReferencePart.bind(source)
  let answer = () => undefined as void
  const held = new Promise<void>((resolve) => (answer = resolve))
  source.readReferencePart = async () => {
    const part = await read()
    await held
    return part
  }
  openGate(source)
  await pass()
  otherTab(() => noteSigningIn())
  answer()
  await pass()
  expect(canAdd()).toBe(false)
  return source
}

const nothingKept = () => Promise.resolve()
const herCopy = () => visit(server, ANA)
const DEVICES: [string, () => Promise<void>][] = [
  ['with nothing kept', nothingKept],
  ['with her copy', herCopy],
]

const sameAgain = () => undefined
const benHere = (source: AppSource) => {
  server.status = sessionAnswer(BEN)
  Object.assign(source, appSource(ledgerOf(BEN)))
  noteAccountHere(BEN)
}

describe.each(DEVICES)('a tab held back by another that is signing in, %s', (_, device) => {
  it.each<[string, string, (source: AppSource) => void, boolean, number]>([
    ['the same person', ANA, sameAgain, true, 0],
    ['nobody, since it did not work', ANA, sameAgain, false, 0],
    ['someone else', BEN, benHere, true, 1],
  ])('opens by itself once the other has signed in %s', async (_who, who, change, signedIn, loads) => {
    await device()
    const source = await heldBack()
    otherTab(() => {
      change(source)
      noteSignInOver(signedIn)
    })
    await pass(100)
    expect(canAdd()).toBe(true)
    expect(shows(mark(who))).toBe(true)
    expect(savedKeys(server)).toEqual([`ledger:${who}`])
    expect(loadedAgain()).toBe(loads)
    expect(everRefused).toBe(false)
  })

  it('opens by itself once the other can no longer be there, when it was closed', async () => {
    await device()
    await heldBack()
    await later(SIGN_IN_ANSWER_MS + 1)
    expect(canAdd()).toBe(true)
    expect(everRefused).toBe(false)
  })

  it('reads nothing until then', async () => {
    await device()
    const source = await heldBack()
    const sent = source.calls.filter((call) => call === 'reference').length
    await pass(LEDGER_ANSWER_MS / 2)
    expect(source.calls.filter((call) => call === 'reference')).toHaveLength(sent)
  })

  it('waits again when a third tab begins to sign in as the second is done', async () => {
    await device()
    await heldBack()
    otherTab(() => {
      noteSignInOver(true)
      noteSigningIn()
    })
    await pass(100)
    expect(canAdd()).toBe(false)
    otherTab(() => noteSignInOver(true))
    await pass(100)
    expect(canAdd()).toBe(true)
    expect(everRefused).toBe(false)
  })

  it('closes when a third tab signs out', async () => {
    await device()
    await heldBack()
    server.status = ended
    otherTab(() => noteAccountHere(''))
    await pass(100)
    expect(shows(mark(ANA))).toBe(false)
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeInTheDocument()
    expect(everRefused).toBe(false)
  })
})

describe('a tab held back with nothing kept', () => {
  it.each([
    ['cannot be reached', down, 100],
    ['says nothing', silent, ACCESS_ANSWER_MS],
  ])('says so, with a way to try again, when the server then %s', async (_, says, wait) => {
    await heldBack()
    server.status = says
    otherTab(() => noteSignInOver(true))
    await pass(wait)
    expect(shows(`${NO_ANSWER}.`)).toBe(true)
    expect(everRefused).toBe(false)

    server.status = sessionAnswer(ANA)
    act(() => screen.getByRole('button', { name: 'Try again' }).click())
    await pass(100)
    expect(canAdd()).toBe(true)
  })

  it('offers to try again once it has waited as long as for any start, and still opens by itself', async () => {
    await heldBack()
    await pass(LEDGER_ANSWER_MS)
    expect(shows(`${NO_ANSWER}.`)).toBe(true)
    otherTab(() => noteSignInOver(true))
    await pass(100)
    expect(canAdd()).toBe(true)
  })
})

describe('a browser that will not write down who is signed in', () => {
  /** The note says the session was ended, as the last tab left it, and stays so whoever the server names. */
  function noteStuck() {
    noteAccountHere('')
    const note = localStorage.getItem.bind(localStorage)
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation((key) => (key === 'keel:account' ? '' : note(key)))
  }

  it.each(DEVICES)('is asked who it is a few times and no more, and says it is refused, %s', async (_, device) => {
    await device()
    noteStuck()
    // After a millisecond, so that a tab that never stops asking fails the test and does not hang it.
    const asked = vi.fn(() => new Promise<void>((resolve) => setTimeout(resolve, 1)).then(sessionAnswer(ANA)))
    server.status = asked
    openGate(guarded())
    await pass()
    await pass(LEDGER_ANSWER_MS / 2)
    const times = asked.mock.calls.length
    expect(times).toBeLessThanOrEqual(7)
    expect(shows(REFUSED)).toBe(true)
    await pass(60_000)
    expect(asked).toHaveBeenCalledTimes(times)
  })
})
