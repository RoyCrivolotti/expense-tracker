/**
 * A sign-out or a deletion whose answer no page heard: the tab was closed, loaded again or ended by the phone after the
 * server had done it. The answer took the session's cookie, so the next start is told only that nobody is signed in, as
 * of a session that ran out. The breaking case is the person's ledger opening then, for whoever holds the device.
 */
import { act, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accountHere, noteAccountHere } from '#src/data/accountHere.ts'
import { ACCESS_ANSWER_MS, SIGN_IN_ANSWER_MS } from '#src/data/answerLimits.ts'
import { STILL_LEAVING_MS, isLeaving } from '#src/data/leaving.ts'
import { appSource } from '#src/testing/appSource.ts'
import {
  ANA,
  BEN,
  down,
  ended,
  installServer,
  json,
  ledgerOf,
  mark,
  openGate,
  pass,
  ranOut,
  refused,
  savedKeys,
  sessionAnswer,
  shows,
  silent,
  visit,
} from '#src/testing/gateHarness.tsx'
import { installInstantDigest } from '#src/testing/instantDigest.ts'
import { LAST_TITLE } from '../settings/deleteWords'
import { SIGN_OUT, SIGN_OUT_EVERYWHERE } from '../settings/sessionWords'
import { noteProof, proofShown, showDeleted } from './accountDeleting'
import { signInWithCode } from './codeSignIn'
import { takeSignInArrival } from './signInArrival'
import { makeVerifier, startSignIn } from './signInFlow'
import { SIGN_IN_HEADING, reasonLine } from './signInWords'

const server = installServer()
installInstantDigest()
const FIRST = { signIns: [{ provider: 'google', email: 'name@example.com', first: true }] }
const button = (name: string) => screen.getByRole('button', { name })

/** What the server says to the deletion; anything else of the account is as for somebody with nothing left to stop. */
let deletion: () => Promise<Response>
function serveAccount() {
  const rest = vi.mocked(fetch).getMockImplementation()!
  vi.mocked(fetch).mockImplementation((url, init) => {
    if (url !== '/api/account') return rest(url, init)
    return init?.method === 'DELETE' ? deletion() : Promise.resolve(json({ renewing: [], captureKey: false }))
  })
}

async function toAccount() {
  fireEvent.click(screen.getAllByRole('button', { name: 'Settings' })[0]!)
  await pass()
  fireEvent.click(screen.getByRole('tab', { name: 'Account' }))
  await pass()
}

/** Each way to leave, up to its last press, with what the server says to it. */
const LEAVE = {
  'signing out': async (answer: () => Promise<Response>) => {
    server.auth['sign-out'] = answer
    await toAccount()
    fireEvent.click(button(SIGN_OUT))
  },
  'signing out everywhere': async (answer: () => Promise<Response>) => {
    server.auth['sign-out-everywhere'] = answer
    await toAccount()
    fireEvent.click(button(SIGN_OUT_EVERYWHERE))
    await pass()
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: SIGN_OUT_EVERYWHERE }))
  },
  'deleting the account': async (answer: () => Promise<Response>) => {
    deletion = answer
    await pass(500)
    expect(screen.getByRole('heading', { name: LAST_TITLE })).toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete account' }))
  },
}
type Way = keyof typeof LEAVE
/** A deletion needs a trip to the provider first, and the page that comes back from it opens on the last question. */
const BEFORE: Partial<Record<Way, () => void>> = { 'deleting the account': () => noteProof({ proved: true }) }
const WAYS = Object.keys(LEAVE) as Way[]
const SAID = {
  'signing out': reasonLine('signed-out'),
  'signing out everywhere': reasonLine('signed-out'),
  'deleting the account': reasonLine('removed'),
}

async function anaOpens(way: Way) {
  server.status = sessionAnswer(ANA, FIRST)
  serveAccount()
  BEFORE[way]?.()
  const view = openGate(appSource(ledgerOf(ANA)))
  await pass()
  expect(savedKeys(server)).toEqual([`ledger:${ANA}`])
  return view
}

/** Ana leaves, the server does it and takes the cookie, and the tab is gone before it has heard. */
async function leftUnheard(way: Way) {
  const view = await anaOpens(way)
  await LEAVE[way](() => {
    server.status = ranOut
    return silent()
  })
  await pass()
  view.unmount()
  expect(accountHere()).toBe(ANA)
  expect(savedKeys(server)).toEqual([`ledger:${ANA}`, 'left'])
}

const start = () => openGate(appSource(ledgerOf(ANA)))

afterEach(() => {
  act(() => showDeleted(null))
  proofShown()
})

describe.each(WAYS)('after %s, with the tab gone before the answer', (way) => {
  it('the next start drops everything and says so, and so does the one after', async () => {
    await leftUnheard(way)
    localStorage.setItem(`exp-onboarding-skipped:${ANA}`, '1')
    const next = start()
    await pass()
    expect(shows(mark(ANA))).toBe(false)
    expect(shows(SAID[way])).toBe(true)
    expect(savedKeys(server)).toEqual([])
    expect(accountHere()).toBe('')
    expect(localStorage.getItem(`exp-onboarding-skipped:${ANA}`)).toBeNull()
    expect(localStorage.getItem('keel:leaving')).toBeNull()
    next.unmount()
    start()
    await pass()
    expect(shows(SAID[way])).toBe(true)
  })

  it.each([
    ['has no network', down, 0],
    ['gets no answer', silent, ACCESS_ANSWER_MS],
    ['finds the server failing', refused(500), 0],
  ])('the next start opens nothing when it %s, and drops everything once it is answered', async (_, answer, ms) => {
    await leftUnheard(way)
    server.status = answer
    const next = start()
    await pass(ms)
    expect(shows(mark(ANA))).toBe(false)
    next.unmount()
    server.status = ranOut
    start()
    await pass()
    expect(savedKeys(server)).toEqual([])
  })

  it('someone else who signs in finds nothing of it', async () => {
    await leftUnheard(way)
    noteAccountHere(BEN)
    server.status = sessionAnswer(BEN)
    openGate(appSource(ledgerOf(BEN)))
    await pass()
    expect(shows(mark(ANA))).toBe(false)
    expect(shows(mark(BEN))).toBe(true)
    expect(savedKeys(server)).toEqual([`ledger:${BEN}`])
    expect(localStorage.getItem('keel:leaving')).toBeNull()
  })

  it('another tab that is open on the same ledger closes when it next asks', async () => {
    await anaOpens(way)
    localStorage.setItem('keel:leaving', `${Date.now()} signed-out ${ANA}`)
    server.status = ranOut
    fireEvent.click(button('Refresh data'))
    await pass()
    expect(shows(mark(ANA))).toBe(false)
    expect(shows(SIGN_IN_HEADING)).toBe(true)
    expect(savedKeys(server)).toEqual([])
  })
})

/**
 * Another window asked to leave, the server did it, and the window was closed before it heard. The one that is open
 * learns of it with the answer to its own press, which is `answer`.
 */
function otherWindowLeft(
  how: 'signed-out' | 'removed',
  answer: () => Promise<Response>,
) {
  localStorage.setItem('keel:leaving', `${Date.now() - 1000} ${how} ${ANA}`)
  return () => {
    server.status = ranOut
    return answer()
  }
}
const PAIRS = WAYS.flatMap((way) => (['signed-out', 'removed'] as const).map((first) => ({ way, first })))

describe('a second window that is still open on the ledger', () => {
  it.each(PAIRS)(
    'drops everything on $way, after the first had $first, and nothing opens it',
    async ({ way, first }) => {
      const view = await anaOpens(way)
      await LEAVE[way](otherWindowLeft(first, ranOut))
      await pass()
      expect(shows(mark(ANA))).toBe(false)
      expect(shows(SIGN_IN_HEADING)).toBe(true)
      expect(shows(reasonLine('everywhere'))).toBe(false)
      expect(shows(reasonLine('removed'))).toBe(false)
      expect([savedKeys(server), accountHere()]).toEqual([[], ''])
      view.unmount()
      server.status = down
      start()
      await pass()
      expect(shows(mark(ANA))).toBe(false)
    },
  )

  it.each(PAIRS)('keeps the ledger shut when $way is refused, after the first had $first', async ({ way, first }) => {
    const view = await anaOpens(way)
    const no = () => Promise.resolve(json({ error: 'no', code: 'carried_over' }, 409))
    await LEAVE[way](otherWindowLeft(first, no))
    await pass()
    expect(isLeaving(ANA)).toBe(true)
    view.unmount()
    start()
    await pass()
    expect(shows(mark(ANA))).toBe(false)
    expect(savedKeys(server)).toEqual([])
  })
})

describe('a browser that does not keep the note', () => {
  it.each(WAYS)('has no copy left by the time %s is sent, when its storage is full', async (way) => {
    const view = await anaOpens(way)
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    const copies = vi.fn()
    await LEAVE[way](() => {
      copies(savedKeys(server).includes(`ledger:${ANA}`))
      server.status = ranOut
      return silent()
    })
    await pass()
    expect(copies).toHaveBeenCalledExactlyOnceWith(false)
    write.mockRestore()
    view.unmount()
    server.status = down
    start()
    await pass()
    expect(shows(mark(ANA))).toBe(false)
  })

  it.each(WAYS)(
    'opens nothing offline after %s when it was killed and forgot it, and drops all online',
    async (way) => {
      await leftUnheard(way)
      localStorage.removeItem('keel:leaving')
      server.status = down
      const next = start()
      await pass()
      expect(shows(mark(ANA))).toBe(false)
      next.unmount()
      server.status = ranOut
      start()
      await pass()
      expect(shows(SAID[way])).toBe(true)
      expect(savedKeys(server)).toEqual([])
    },
  )
})

it.each([
  ['signing out', '/api/auth/sign-out'],
  ['signing out everywhere', '/api/auth/sign-out-everywhere'],
  ['deleting the account', '/api/account'],
] as const)('%s is finished by the browser when the tab is closed on it', async (way, path) => {
  await anaOpens(way)
  await LEAVE[way](silent)
  await pass()
  const sent = vi.mocked(fetch).mock.calls.filter(([url, init]) => url === path && init?.method)
  expect(sent.map(([, init]) => init?.keepalive)).toEqual([true])
})

describe('somebody who did not leave after all', () => {
  it.each(WAYS)('opens their copy as before, when the server refuses %s', async (way) => {
    const answer = () => Promise.resolve(json({ error: 'no', code: 'carried_over' }, 409))
    const view = await anaOpens(way)
    await LEAVE[way](answer)
    await pass()
    expect(isLeaving(ANA)).toBe(false)
    view.unmount()
    server.status = down
    start()
    await pass()
    expect(shows(mark(ANA))).toBe(true)
  })

  it.each(
    WAYS.flatMap((way) => [
      { way, got: 'no answer', answer: silent },
      { way, got: 'a lost connection', answer: down },
    ]),
  )('opens it again once the server has named them, when $way got $got', async ({ way, answer }) => {
    const now = vi.spyOn(Date, 'now')
    const at = Date.now()
    now.mockReturnValue(at)
    const view = await anaOpens(way)
    await LEAVE[way](answer)
    await pass(SIGN_IN_ANSWER_MS)
    expect(isLeaving(ANA)).toBe(true)
    view.unmount()
    now.mockReturnValue(at + STILL_LEAVING_MS)
    const next = start()
    await pass()
    expect(shows(mark(ANA))).toBe(true)
    next.unmount()
    server.status = down
    start()
    await pass()
    expect(shows(mark(ANA))).toBe(true)
    now.mockRestore()
  })

  it('opens it offline when the page that failed to sign out went on, and has read nothing since', async () => {
    const now = vi.spyOn(Date, 'now')
    const at = Date.now()
    now.mockReturnValue(at)
    const view = await anaOpens('signing out')
    await LEAVE['signing out'](down)
    await pass()
    expect(savedKeys(server)).toContain('left')
    now.mockReturnValue(at + STILL_LEAVING_MS)
    // Settings asks who is signed in each time the Account tab is opened.
    fireEvent.click(screen.getAllByRole('button', { name: 'Dashboard' })[0]!)
    await pass()
    await toAccount()
    expect(savedKeys(server)).toEqual([`ledger:${ANA}`])
    view.unmount()
    server.status = down
    start()
    await pass()
    expect(shows(mark(ANA))).toBe(true)
    now.mockRestore()
  })

  it.each([
    [
      'by a trip to the provider',
      async () => {
        void startSignIn('google', undefined, () => undefined)
        await pass()
        const hash = `#signed-in=${makeVerifier()}`
        takeSignInArrival({ hash, origin: window.location.origin, pathname: '/', search: '' }, window.history)
      },
    ],
    [
      'with the review code',
      async () => {
        server.auth.review = () => Promise.resolve(json({ ok: true, account: ANA }))
        void signInWithCode('a code', () => undefined)
        await pass()
      },
    ],
  ])('opens it offline once they have signed in again %s, however soon', async (_, signIn) => {
    await leftUnheard('signing out')
    await signIn()
    server.status = sessionAnswer(ANA)
    const next = start()
    await pass()
    expect(shows(mark(ANA))).toBe(true)
    next.unmount()
    server.status = down
    start()
    await pass()
    expect(shows(mark(ANA))).toBe(true)
  })

  it.each([
    ['ran out by itself', ranOut, true, [`ledger:${ANA}`]],
    ['was ended from another device', ended, false, []],
  ])('whose session %s is told and shown what they were before', async (_, answer, opens, kept) => {
    await visit(server, ANA)
    server.status = answer
    start()
    await pass()
    expect(shows(mark(ANA))).toBe(opens)
    expect(savedKeys(server)).toEqual(kept)
  })
})
