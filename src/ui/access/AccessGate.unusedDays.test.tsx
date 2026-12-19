/**
 * A computer that is not used for 7 days, on a host of the app's own sign-in, through the whole app: what is shown, what is
 * kept and what is removed, with a network and without, with the clock moved, a form open, two tabs and two people. A
 * phone, and the old address, do none of it. Days pass by the test's clock.
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accountHere, noteAccountHere, noteSignInOver } from '#src/data/accountHere.ts'
import { ACCESS_ANSWER_MS } from '#src/data/answerLimits.ts'
import { noteNobodyHere } from '#src/data/unusedDays.ts'
import { appSource } from '#src/testing/appSource.ts'
import {
  ANA,
  BEN,
  OWNER,
  accessAnswer,
  canAdd,
  down,
  ended,
  installServer,
  isStatus,
  ledgerOf,
  mark,
  openGate,
  pass,
  ranOut,
  refused,
  savedKeys,
  sessionAnswer,
  setOnline,
  shows,
  silent,
  slow,
  visit,
} from '#src/testing/gateHarness.tsx'
import { useHoldUpdateReload } from '../hooks/updateReloadHold'
import { LAST_DAYS } from '../settings/sessionWords'
import { SIGN_IN_ENDED } from './signInEnded'
import { arrivalShown } from './signInArrival'
import { HIDDEN_SENTENCES, OFFLINE_SENTENCES, SIGN_IN_HEADING, reasonLine } from './signInWords'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const NOTE = 'keel:last-used'
const server = installServer()
const onComputer = (who: string) => sessionAnswer(who, { idleDays: 7 })
const onPhone = (who: string) => sessionAnswer(who, { idleDays: 60 })

let clock = Date.now()
beforeEach(() => {
  clock = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => clock)
  arrivalShown()
})
afterEach(() => void vi.restoreAllMocks())

const open = (who = ANA) => openGate(appSource(ledgerOf(who)))
const hidden = () => shows(HIDDEN_SENTENCES[0])
const signedOutFor = () => shows(reasonLine('unused'))
const isOff = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-disabled') === 'true'
const asked = () => vi.mocked(fetch).mock.calls.filter(([url]) => isStatus(url)).length
const askedNobodyThere = () =>
  vi.mocked(fetch).mock.calls.filter(([url]) => url === '/api/access/status?unattended').length
const offline = () => {
  setOnline(false)
  server.status = down
}
/** Somebody looks at the app, or does something in it. */
const looksAt = () => act(() => void document.dispatchEvent(new Event('visibilitychange')))
const presses = () => act(() => void fireEvent.pointerDown(document.body))

/** Stands for a form: what holds typing takes this hold. */
function OpenForm() {
  useHoldUpdateReload()
  return <div role="dialog" aria-label="form" />
}

describe('opened again on a computer', () => {
  describe.each([
    ['just under 7 days', 7 * DAY - 1, false],
    ['7 days', 7 * DAY, true],
    ['a year', 365 * DAY, true],
  ])('after %s', (_, unusedFor, unused) => {
    beforeEach(async () => {
      await visit(server, ANA, onComputer(ANA))
      clock += unusedFor
    })

    it('with no network, shows the copy or says that it is hidden, and removes nothing', async () => {
      offline()
      open()
      await pass()
      expect(shows(mark(ANA))).toBe(!unused)
      expect(hidden()).toBe(unused)
      expect(savedKeys(server)).toEqual([`ledger:${ANA}`])
      if (!unused) return
      expect(shows(SIGN_IN_HEADING)).toBe(true)
      expect(shows(HIDDEN_SENTENCES[1])).toBe(true)
      expect(shows(OFFLINE_SENTENCES[1])).toBe(false)
      expect(isOff('Continue with Apple')).toBe(true)
      expect(isOff('Continue with Google')).toBe(true)
    })

    it('with a server that says nothing, does the same', async () => {
      server.status = silent
      open()
      await pass(ACCESS_ANSWER_MS)
      expect(shows(mark(ANA))).toBe(!unused)
      expect(hidden()).toBe(unused)
      expect(savedKeys(server)).toEqual([`ledger:${ANA}`])
    })

    it('with the session over, shows the copy with its notice, or removes it and says why', async () => {
      server.status = ranOut
      open()
      await pass()
      expect(shows(mark(ANA))).toBe(!unused)
      expect(shows(SIGN_IN_ENDED.split('\n')[0]!)).toBe(!unused)
      expect(signedOutFor()).toBe(unused)
      expect(savedKeys(server)).toEqual(unused ? [] : [`ledger:${ANA}`])
    })

    it('with the session still live, opens the app and starts the days again', async () => {
      server.status = onComputer(ANA)
      open()
      await pass()
      expect(canAdd()).toBe(true)
      expect(savedKeys(server)).toEqual([`ledger:${ANA}`])
      expect(localStorage.getItem(NOTE)).toBe(`${clock} ${ANA}`)
    })

    it('with a server in trouble, shows none of it and removes nothing', async () => {
      server.status = refused(500)
      open()
      await pass()
      expect(shows(mark(ANA))).toBe(false)
      expect(savedKeys(server)).toEqual([`ledger:${ANA}`])
    })
  })

  it.each<[string, () => Promise<Response>]>([
    // What `fetch` hands a page that does not follow redirects: a network's own sign-in page, at an inn or on a train.
    ['sends it to a page of its own', () => Promise.resolve({ type: 'opaqueredirect', ok: false } as Response)],
    ['answers with a page of its own', () => Promise.resolve(new Response('<h1>Welcome</h1>'))],
  ])('on day 8 a network that %s removes nothing: it is not the server', async (_, portal) => {
    await visit(server, ANA, onComputer(ANA))
    clock += 8 * DAY
    server.status = portal
    open()
    await pass(1000)
    expect(shows(mark(ANA))).toBe(false)
    expect(signedOutFor()).toBe(false)
    expect(savedKeys(server)).toEqual([`ledger:${ANA}`])
  })

  describe('a copy the app cannot open', () => {
    const snapshots = () => server.idb.stores.get('snapshots')!
    const ofAna = () => snapshots().get(`ledger:${ANA}`) as Record<string, unknown>
    const older = () => void snapshots().set(`ledger:${ANA}`, { ...ofAna(), version: 1 })
    const beside = () => void snapshots().set(`ledger:${BEN}`, { ...ofAna(), key: `ledger:${BEN}`, owner: BEN })

    it.each<[string, () => void, string[]]>([
      ['saved by an older version of it', older, []],
      ['with another person’s beside it, which stays', beside, [`ledger:${BEN}`]],
    ])('%s, is removed on day 8 and not before', async (_, changes, left) => {
      await visit(server, ANA, onComputer(ANA))
      changes()
      const before = savedKeys(server)
      server.status = ranOut
      clock += 7 * DAY - 1
      const view = open()
      await pass(500)
      expect(savedKeys(server)).toEqual(before)
      view.unmount()
      clock += 1
      open()
      await pass(500)
      expect(savedKeys(server)).toEqual(left)
      expect(signedOutFor()).toBe(true)
    })

    it('stays on a phone, however old', async () => {
      await visit(server, ANA, onPhone(ANA))
      older()
      clock += 61 * DAY
      server.status = ranOut
      open()
      await pass(500)
      expect(savedKeys(server)).toEqual([`ledger:${ANA}`])
    })
  })

  it('never draws a row of a hidden copy, and opens it once the server says the session is live after all', async () => {
    await visit(server, ANA, onComputer(ANA))
    clock += 8 * DAY
    offline()
    let seen = false
    const looks = new MutationObserver(() => void (seen ||= shows(mark(ANA))))
    looks.observe(document.body, { childList: true, subtree: true })
    open()
    await pass()
    expect(hidden()).toBe(true)
    expect(seen).toBe(false)
    looks.disconnect()
    setOnline(true)
    server.status = onComputer(ANA)
    act(() => void window.dispatchEvent(new Event('online')))
    await pass()
    expect(canAdd()).toBe(true)
  })

  it('removes it as soon as there is a network and the session is over, and then says the other line', async () => {
    await visit(server, ANA, onComputer(ANA))
    clock += 8 * DAY
    offline()
    const view = open()
    await pass()
    expect(savedKeys(server)).toHaveLength(1)
    setOnline(true)
    server.status = ranOut
    act(() => void window.dispatchEvent(new Event('online')))
    await pass(500)
    expect(savedKeys(server)).toEqual([])
    expect(signedOutFor()).toBe(true)
    expect(hidden()).toBe(false)
    expect(isOff('Continue with Google')).toBe(false)

    // Loaded again it says the same, with a network, and has nothing hidden to speak of without one.
    view.unmount()
    const again = open()
    await pass()
    expect(signedOutFor()).toBe(true)
    again.unmount()
    offline()
    open()
    await pass()
    expect(hidden()).toBe(false)
    expect(shows(/There is no saved data on this device yet/)).toBe(true)
  })

  it('opened every few days with no network, goes on showing the copy for as long as that goes on', async () => {
    await visit(server, ANA, onComputer(ANA))
    offline()
    for (let trip = 0; trip < 5; trip++) {
      clock += 6 * DAY
      const view = open()
      await pass()
      expect(shows(mark(ANA))).toBe(true)
      view.unmount()
    }
    clock += 7 * DAY
    open()
    await pass()
    expect(hidden()).toBe(true)
  })

  it('but not while the server says the session is over: that is no use of it', async () => {
    await visit(server, ANA, onComputer(ANA))
    const last = localStorage.getItem(NOTE)
    clock += 6 * DAY
    server.status = ranOut
    open()
    await pass()
    expect(shows(mark(ANA))).toBe(true)
    const before = asked()
    presses()
    looksAt()
    await pass()
    expect(localStorage.getItem(NOTE)).toBe(last)
    expect(asked()).toBe(before)
  })

  it('nor in a tab that opens behind others', async () => {
    await visit(server, ANA, onComputer(ANA))
    const last = localStorage.getItem(NOTE)
    clock += 6 * DAY
    offline()
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    open()
    await pass()
    expect(localStorage.getItem(NOTE)).toBe(last)
    state.mockReturnValue('visible')
    looksAt()
    await pass()
    expect(localStorage.getItem(NOTE)).toBe(`${clock} ${ANA}`)
  })

  it.each([
    ['of the days', [NOTE]],
    ['of who was signed in too', [NOTE, 'keel:account']],
  ])('a browser that has lost its note %s hides and removes the copy all the same', async (_, lost) => {
    await visit(server, ANA, onComputer(ANA))
    for (const key of lost) localStorage.removeItem(key)
    clock += 7 * DAY + HOUR
    offline()
    const view = open()
    await pass()
    expect(shows(mark(ANA))).toBe(false)
    expect(hidden()).toBe(true)
    view.unmount()
    setOnline(true)
    server.status = ranOut
    open()
    await pass()
    expect(signedOutFor()).toBe(true)
    expect(savedKeys(server)).toEqual([])
  })
})

describe('the clock of the computer', () => {
  it('set forward hides the copy and removes nothing, and set right again shows it', async () => {
    await visit(server, ANA, onComputer(ANA))
    const right = clock
    clock += 30 * DAY
    offline()
    const view = open()
    await pass()
    expect(hidden()).toBe(true)
    view.unmount()
    clock = right + DAY
    open()
    await pass()
    expect(shows(mark(ANA))).toBe(true)
  })

  it('set back shows it, and its 7 days count from then', async () => {
    await visit(server, ANA, onComputer(ANA))
    clock -= 400 * DAY
    offline()
    const view = open()
    await pass()
    expect(shows(mark(ANA))).toBe(true)
    view.unmount()
    clock += 7 * DAY
    open()
    await pass()
    expect(hidden()).toBe(true)
  })
})

describe('left open on a computer', () => {
  async function leftOpen() {
    server.status = onComputer(ANA)
    const view = open()
    await pass()
    expect(canAdd()).toBe(true)
    return view
  }

  it('is gone as soon as it is looked at after 7 days, before the server has said anything', async () => {
    await leftOpen()
    clock += 7 * DAY
    const held = slow()
    server.status = held.ask
    looksAt()
    expect(shows(mark(ANA))).toBe(false)
    held.answer(ranOut)
    await pass()
    expect(signedOutFor()).toBe(true)
    expect(savedKeys(server)).toEqual([])
  })

  it('and stays when it is looked at before that, which asks the server and starts them again', async () => {
    await leftOpen()
    clock += 7 * DAY - 1
    looksAt()
    await pass()
    expect(canAdd()).toBe(true)
    expect(localStorage.getItem(NOTE)).toBe(`${clock} ${ANA}`)
  })

  it('goes by itself with nobody there, an hour later, and asks nothing before', async () => {
    await leftOpen()
    const before = asked()
    clock += 7 * DAY + HOUR - 1
    await pass(60_000)
    expect(asked()).toBe(before)
    expect(canAdd()).toBe(true)
    clock += 1
    server.status = ranOut
    await pass(60_000)
    expect(signedOutFor()).toBe(true)
  })

  it('with nobody there, a session that is live a little longer is not started again by being asked of', async () => {
    await leftOpen()
    const last = localStorage.getItem(NOTE)
    const before = asked()
    clock += 7 * DAY + HOUR
    await pass(60_000)
    expect(askedNobodyThere()).toBe(1)
    expect(canAdd()).toBe(true)
    expect(localStorage.getItem(NOTE)).toBe(last)
    // Its clock had gained on the server's, whose own limit has passed by the next time.
    server.status = ranOut
    vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 10 * 60_000)
    await pass(60_000)
    expect(signedOutFor()).toBe(true)
    expect(savedKeys(server)).toEqual([])
    expect(askedNobodyThere()).toBe(asked() - before)
  })

  it('touched while that is asked, asks again as a use', async () => {
    await leftOpen()
    clock += 7 * DAY + HOUR
    const held = slow()
    server.status = held.ask
    await pass(60_000)
    expect(askedNobodyThere()).toBe(1)
    server.status = onComputer(ANA)
    looksAt()
    expect(shows(mark(ANA))).toBe(false)
    await pass()
    expect(canAdd()).toBe(true)
    expect(localStorage.getItem(NOTE)).toBe(`${clock} ${ANA}`)
    held.answer(ranOut)
    await pass()
    expect(canAdd()).toBe(true)
  })

  it.each([
    ['nobody has used it for an hour', HOUR, true],
    ['it was used just now', HOUR - 1, false],
  ])('loaded again for a new version when %s, says so to the server', async (_, unusedFor, nobody) => {
    const view = await leftOpen()
    const last = localStorage.getItem(NOTE)
    clock += unusedFor
    noteNobodyHere()
    view.unmount()
    open()
    await pass()
    expect(canAdd()).toBe(true)
    expect(askedNobodyThere()).toBe(nobody ? 1 : 0)
    expect(localStorage.getItem(NOTE)).toBe(nobody ? last : `${clock} ${ANA}`)
    presses()
    await pass()
    expect(localStorage.getItem(NOTE)).toBe(`${clock} ${ANA}`)
  })

  it.each([
    ['nobody has used it for an hour', HOUR, true],
    ['it was used just now', HOUR - 1, false],
  ])('on the copy when the network is back and %s, opens and says so to the server', async (_, unusedFor, nobody) => {
    await visit(server, ANA, onComputer(ANA))
    offline()
    open()
    await pass()
    const last = localStorage.getItem(NOTE)
    clock += unusedFor
    setOnline(true)
    server.status = onComputer(ANA)
    act(() => void window.dispatchEvent(new Event('online')))
    await pass()
    expect(canAdd()).toBe(true)
    expect(askedNobodyThere()).toBe(nobody ? 1 : 0)
    expect(localStorage.getItem(NOTE)).toBe(nobody ? last : `${clock} ${ANA}`)
  })

  it('with no network, says that the copy is hidden', async () => {
    await leftOpen()
    clock += 8 * DAY
    offline()
    looksAt()
    await pass()
    expect(shows(mark(ANA))).toBe(false)
    expect(hidden()).toBe(true)
    expect(savedKeys(server)).toHaveLength(1)
  })

  it('on the copy, goes the same way', async () => {
    await visit(server, ANA, onComputer(ANA))
    server.status = ranOut
    open()
    await pass()
    expect(shows(mark(ANA))).toBe(true)
    clock += 7 * DAY
    looksAt()
    await pass()
    expect(signedOutFor()).toBe(true)
    expect(savedKeys(server)).toEqual([])
  })

  it.each<[string, () => Promise<Response>, () => boolean, number]>([
    ['the session is over', ranOut, signedOutFor, 0],
    ['there is no network', down, hidden, 1],
  ])('on the copy with nobody there, goes by itself when %s', async (_, status, says, kept) => {
    await visit(server, ANA, onComputer(ANA))
    server.status = ranOut
    open()
    await pass()
    expect(shows(mark(ANA))).toBe(true)
    clock += 7 * DAY + HOUR
    const held = slow()
    server.status = held.ask
    await pass(60_000)
    expect(shows(mark(ANA))).toBe(false)
    held.answer(status)
    await pass()
    expect(shows(mark(ANA))).toBe(false)
    expect(says()).toBe(true)
    expect(savedKeys(server)).toHaveLength(kept)
  })

  it.each([
    ['fails', down, 0],
    ['says nothing', silent, ACCESS_ANSWER_MS],
  ])('loaded again with nobody there, is not used because the network %s', async (_, status, ms) => {
    const view = await leftOpen()
    const last = localStorage.getItem(NOTE)
    clock += DAY
    noteNobodyHere()
    view.unmount()
    server.status = status
    open()
    await pass(ms)
    expect(shows(mark(ANA))).toBe(true)
    expect(localStorage.getItem(NOTE)).toBe(last)
  })

  it('in use, asks the server about once an hour and no more', async () => {
    await leftOpen()
    const before = asked()
    clock += HOUR - 1
    presses()
    await pass()
    expect(asked()).toBe(before)
    clock += 1
    presses()
    presses()
    await pass()
    presses()
    await pass()
    expect(asked()).toBe(before + 1)
  })

  it.each<[string, () => unknown]>([
    ['a key', () => fireEvent.keyDown(document.body, { key: 'a' })],
    ['the window coming to the front', () => fireEvent.focus(window)],
  ])('counts %s as a use, and nothing in a tab that is not on the screen', async (_, does) => {
    await leftOpen()
    const before = asked()
    clock += HOUR
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    act(() => void does())
    await pass()
    expect(asked()).toBe(before)
    state.mockReturnValue('visible')
    act(() => void does())
    await pass()
    expect(asked()).toBe(before + 1)
    expect(localStorage.getItem(NOTE)).toBe(`${clock} ${ANA}`)
  })

  it('in use with a server in trouble, asks it every 30 seconds at most, and an error is no use', async () => {
    await leftOpen()
    const last = localStorage.getItem(NOTE)
    const before = asked()
    clock += HOUR
    server.status = refused(500)
    const runs = vi.spyOn(performance, 'now').mockReturnValue(1000)
    for (const [at, times] of [
      [1000, 1],
      [30_999, 1],
      [31_000, 2],
    ] as const) {
      runs.mockReturnValue(at)
      presses()
      await pass()
      expect(asked()).toBe(before + times)
    }
    expect(localStorage.getItem(NOTE)).toBe(last)
  })

  it('in use with no network, starts the days again without it', async () => {
    await leftOpen()
    offline()
    for (let day = 0; day < 4; day++) {
      clock += 3 * DAY
      await act(async () => {
        vi.spyOn(performance, 'now').mockReturnValue((day + 1) * 3 * DAY)
        await Promise.resolve()
      })
      presses()
      await pass()
      expect(localStorage.getItem(NOTE)).toBe(`${clock} ${ANA}`)
      expect(shows(mark(ANA))).toBe(true)
    }
  })

  describe('with a form open', () => {
    const withForm = async () => {
      await leftOpen()
      return render(<OpenForm />)
    }

    it('stays under it while the server is asked, and for good when it was only the clock that moved', async () => {
      const form = await withForm()
      clock += 30 * DAY
      const held = slow()
      server.status = held.ask
      presses()
      await pass(ACCESS_ANSWER_MS - 500)
      expect(canAdd()).toBe(true)
      held.answer(onComputer(ANA))
      await pass()
      expect(canAdd()).toBe(true)
      expect(localStorage.getItem(NOTE)).toBe(`${clock} ${ANA}`)
      form.unmount()
    })

    it.each<[string, () => Promise<Response>, number, () => boolean]>([
      ['the session is over', ranOut, 0, signedOutFor],
      ['there is no network', down, 0, hidden],
      ['the server says nothing', silent, ACCESS_ANSWER_MS, hidden],
    ])('closes when %s: nobody has typed in it for 7 days', async (_, status, ms, says) => {
      const form = await withForm()
      clock += 8 * DAY
      server.status = status
      presses()
      await pass(ms)
      expect(shows(mark(ANA))).toBe(false)
      expect(says()).toBe(true)
      form.unmount()
    })

    it('is asked about anew when it goes unused a second time', async () => {
      const form = await withForm()
      for (const status of [onComputer(ANA), ranOut]) {
        clock += 8 * DAY
        server.status = status
        presses()
        await pass()
      }
      expect(signedOutFor()).toBe(true)
      form.unmount()
    })

    it('closes at the first touch even when the server was asked of a use just before the computer slept', async () => {
      const form = await withForm()
      clock += HOUR
      presses()
      await pass()
      clock += 7 * DAY
      server.status = ranOut
      presses()
      await pass()
      expect(signedOutFor()).toBe(true)
      form.unmount()
    })

    it('is left alone by a session that is over before the 7 days are', async () => {
      const form = await withForm()
      clock += 3 * DAY
      server.status = ranOut
      presses()
      await pass()
      expect(canAdd()).toBe(true)
      form.unmount()
    })
  })
})

describe('two tabs', () => {
  it('one that is used keeps the other open, with nothing asked by it', async () => {
    server.status = onComputer(ANA)
    open()
    await pass()
    const before = asked()
    clock += 6 * DAY
    // The other tab was used, and wrote it down.
    localStorage.setItem(NOTE, `${clock} ${ANA}`)
    clock += 6 * DAY
    await pass(60_000)
    expect(canAdd()).toBe(true)
    expect(asked()).toBe(before)
  })

  it('one that hides the copy opens once the same person has signed in from another', async () => {
    await visit(server, ANA, onComputer(ANA))
    clock += 8 * DAY
    server.status = down
    open()
    await pass()
    expect(hidden()).toBe(true)
    server.status = onComputer(ANA)
    act(() => {
      noteSignInOver(true)
      window.dispatchEvent(new StorageEvent('storage', {}))
    })
    await pass()
    expect(canAdd()).toBe(true)
    expect(hidden()).toBe(false)
  })

  it('one that has closed opens when someone signs in from another, as whoever that is', async () => {
    server.status = onComputer(ANA)
    const view = open()
    await pass()
    clock += 8 * DAY
    server.status = ranOut
    looksAt()
    await pass()
    expect(signedOutFor()).toBe(true)
    server.status = onComputer(BEN)
    act(() => {
      noteAccountHere(BEN)
      window.dispatchEvent(new StorageEvent('storage', { key: 'keel:account', newValue: BEN }))
    })
    await pass(1000)
    expect(accountHere()).toBe(BEN)
    expect(signedOutFor()).toBe(false)
    expect(localStorage.getItem(NOTE)).toBe(`${clock} ${BEN}`)
    view.unmount()
  })
})

describe('whose copy it is', () => {
  it('another person’s stays hidden and stays there, whatever the days of the one signed in', async () => {
    await visit(server, ANA, onComputer(ANA))
    noteAccountHere(BEN)
    clock += 8 * DAY
    server.status = ranOut
    open(BEN)
    await pass()
    expect(shows(mark(ANA))).toBe(false)
    expect(savedKeys(server)).toEqual([`ledger:${ANA}`])
  })

  it('a session ended on purpose takes the copy and the note at any time', async () => {
    await visit(server, ANA, onComputer(ANA))
    server.status = ended
    open()
    await pass()
    expect(savedKeys(server)).toEqual([])
    expect(localStorage.getItem(NOTE)).toBeNull()
    expect(signedOutFor()).toBe(false)
  })
})

describe('where no days are counted', () => {
  it.each([
    ['59 days', 59 * DAY],
    ['61 days', 61 * DAY],
  ])('a phone’s copy opens after %s as it always has, with a network and without', async (_, unusedFor) => {
    await visit(server, ANA, onPhone(ANA))
    expect(localStorage.getItem(NOTE)).toBeNull()
    clock += unusedFor
    server.status = ranOut
    const view = open()
    await pass()
    expect(shows(mark(ANA))).toBe(true)
    looksAt()
    await pass()
    expect(shows(mark(ANA))).toBe(true)
    view.unmount()
    offline()
    open()
    await pass()
    expect(shows(mark(ANA))).toBe(true)
    expect(savedKeys(server)).toEqual([`ledger:${ANA}`])
  })

  it('nor does a tab left open on a phone ask for itself or close', async () => {
    server.status = onPhone(ANA)
    open()
    await pass()
    const before = asked()
    clock += 30 * DAY
    looksAt()
    presses()
    await pass(60_000)
    expect(canAdd()).toBe(true)
    expect(asked()).toBe(before)
  })

  it('at the old address the copy opens after any time, and the note is neither read nor written', async () => {
    const get = vi.spyOn(Storage.prototype, 'getItem')
    const set = vi.spyOn(Storage.prototype, 'setItem')
    const remove = vi.spyOn(Storage.prototype, 'removeItem')
    await visit(server, OWNER, accessAnswer(OWNER))
    clock += 400 * DAY
    offline()
    open(OWNER)
    await pass()
    looksAt()
    presses()
    await pass(60_000)
    expect(shows(mark(OWNER))).toBe(true)
    expect(savedKeys(server)).toEqual([`ledger:${OWNER}`])
    expect(server.idb.stores.get('snapshots')!.get(`ledger:${OWNER}`)).not.toHaveProperty('unusedDays')
    for (const used of [get, set, remove]) expect(used.mock.calls.map(([key]) => key)).not.toContain(NOTE)
  })
})

describe('Settings, Account', () => {
  async function toAccount() {
    fireEvent.click(screen.getAllByRole('button', { name: 'Settings' })[0]!)
    await pass()
    fireEvent.click(screen.getByRole('tab', { name: 'Account' }))
    await pass()
  }

  it.each([
    ['a computer', onComputer, true],
    ['a phone', onPhone, false],
  ])('says it on %s: live, with a session that is over and with no network', async (_, named, says) => {
    server.status = named(ANA)
    open()
    await pass()
    await toAccount()
    expect(shows(LAST_DAYS)).toBe(says)
    server.status = ranOut
    fireEvent.click(screen.getByRole('button', { name: 'Refresh data' }))
    await pass(1000)
    // The copy opens on the Dashboard.
    await toAccount()
    expect(shows(LAST_DAYS)).toBe(says)
    offline()
    act(() => void window.dispatchEvent(new Event('offline')))
    await pass()
    expect(shows(LAST_DAYS)).toBe(says)
  })
})
