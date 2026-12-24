/**
 * Somebody who has signed in and has no ledger yet, through the whole gate. The breaking cases come first: a press that
 * is made twice or is lost, another tab, another person, a session that is over, and the wrong button of the two.
 */
import { act, fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { accountHere, noteAccountHere } from '#src/data/accountHere.ts'
import { ACCESS_ANSWER_MS, SIGN_IN_ANSWER_MS } from '#src/data/answerLimits.ts'
import { lastProvider, noteLastProvider } from '#src/data/lastProvider.ts'
import { appSource } from '#src/testing/appSource.ts'
import {
  ANA,
  BEN,
  NOT_ENTITLED,
  OWNER,
  accessAnswer,
  down,
  ended,
  installServer,
  json,
  ledgerOf,
  loadedAgain,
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
import { APPLE_HIDES, SIGNED_IN_AS, SIGNING_OUT, SIGN_OUT, STILL_SIGNED_IN } from '../settings/sessionWords'
import {
  CANT_START,
  NEW_LEDGER,
  OFFLINE_START,
  OTHER_ACCOUNT,
  START,
  STARTING,
  START_FAILED,
  WAY_BACK,
} from './newLedgerWords'
import { FIRST_TIME, SIGN_IN_HEADING, lastTime, reasonLine } from './signInWords'

const server = installServer()
const ok = () => Promise.resolve(json({ ok: true }))
const button = (name: string) => screen.getByRole('button', { name })
const isOff = (each: HTMLElement) => each.getAttribute('aria-disabled') === 'true' && !each.hasAttribute('disabled')
const isScreen = () => screen.queryByRole('heading', { name: NEW_LEDGER }) !== null
const calls = () => vi.mocked(fetch).mock.calls as [string, RequestInit?][]
const sent = (path: string) => calls().filter(([url]) => url === path)
const asked = () => calls().filter(([url]) => url.startsWith('/api/access/status')).length

const APPLE = { signIns: [{ provider: 'apple', email: 'name@example.com' }] }
const newcomer = (
  account = ANA,
  extra: Record<string, unknown> = APPLE,
) => sessionAnswer(account, { isNew: true, ...NOT_ENTITLED, ...extra })

/** The server as it really is: the start is what makes the next status say that there is a ledger. */
const startsLedger = () => {
  server.status = sessionAnswer(ANA, APPLE)
  return ok()
}

async function openNew(status = newcomer()) {
  server.status = status
  server.auth.welcome = vi.fn(startsLedger)
  const view = openGate(appSource(ledgerOf(ANA)))
  await pass()
  expect(isScreen()).toBe(true)
  return view
}

async function press(name: string) {
  fireEvent.click(button(name))
  await pass()
}

describe('a person with no ledger yet', () => {
  it('sees which account this is and nothing of the app, which asks the server for nothing', async () => {
    await openNew()
    expect(shows('Signed in with Apple')).toBe(true)
    expect(shows('name@example.com')).toBe(true)
    expect(shows(`${OTHER_ACCOUNT} ${WAY_BACK}`)).toBe(true)
    expect(shows(mark(ANA))).toBe(false)
    expect(calls().every(([url]) => url.startsWith('/api/access/status'))).toBe(true)
    expect(savedKeys(server)).toEqual([])
  })

  it('starts a ledger with one press, and the app opens on what the server then says', async () => {
    await openNew()
    await press(START)
    expect(sent('/api/auth/welcome')).toHaveLength(1)
    expect(sent('/api/auth/welcome')[0]?.[1]).toMatchObject({ method: 'POST', body: '{}' })
    expect(isScreen()).toBe(false)
    expect(shows(mark(ANA))).toBe(true)
  })

  it('is told with whom they signed in as far as it is known', async () => {
    const view = await openNew(newcomer(ANA, { signIns: [{ provider: 'apple', email: null }], email: null }))
    expect(shows(APPLE_HIDES)).toBe(true)
    view.unmount()
    await openNew(
      newcomer(ANA, { signIns: [{ provider: 'test', email: 'test@example.com' }], email: 'test@example.com' }),
    )
    expect(shows(SIGNED_IN_AS)).toBe(true)
    expect(shows('test@example.com')).toBe(true)
  })

  it.each([
    [{ state: 'none' }, 'The first month is free, and you don’t need a subscription for it.'],
    [
      { state: 'running', began: '2026-12-20T12:00:00.000Z', ends: '2027-01-20T12:00:00.000Z' },
      'You deleted your account, but your free month runs until 20 January 2027.',
    ],
    [
      { state: 'over', began: '2026-12-20T12:00:00.000Z', ends: '2027-01-20T12:00:00.000Z' },
      'Your free month ended on 20 January 2027.',
    ],
  ])('is told what Start gives, as the server says: %j', async (freeMonth, line) => {
    await openNew(newcomer(ANA, { ...APPLE, freeMonth }))
    expect(screen.queryByText(line, { exact: false })).not.toBeNull()
  })

  it('is promised no month when the server could not say', async () => {
    await openNew()
    expect(shows(/free month|first month/)).toBe(false)
  })

  it('can read both pages before agreeing to them', async () => {
    await openNew()
    const sentence = screen.getByText(/By starting, you accept/)
    expect(sentence.textContent).toBe('By starting, you accept the Terms of use and the Privacy policy.')
    expect(within(sentence).getByRole('link', { name: 'Terms of use' })).toHaveAttribute('href', '/terms')
    expect(within(sentence).getByRole('link', { name: 'Privacy policy' })).toHaveAttribute('href', '/privacy')
  })
})

describe('Start', () => {
  it('pressed twice is sent once, and says that it is at it', async () => {
    await openNew()
    const held = slow()
    server.auth.welcome = held.ask
    fireEvent.click(button(START))
    await pass()
    expect(isOff(button(STARTING))).toBe(true)
    expect(isOff(button(SIGN_OUT))).toBe(true)
    fireEvent.click(button(STARTING))
    fireEvent.click(button(SIGN_OUT))
    await pass()
    expect(sent('/api/auth/welcome')).toHaveLength(1)
    expect(sent('/api/auth/sign-out')).toHaveLength(0)
    held.answer(startsLedger)
    await pass()
    expect(shows(mark(ANA))).toBe(true)
  })

  it.each([
    ['is not reached', down, CANT_START],
    ['fails', refused(500), START_FAILED],
    ['refuses', refused(400), START_FAILED],
  ])('when the server %s, says so and can be pressed again', async (_, answer, line) => {
    await openNew()
    server.auth.welcome = answer
    await press(START)
    expect(screen.getByRole('status')).toHaveTextContent(line)
    server.auth.welcome = startsLedger
    await press(START)
    expect(shows(mark(ANA))).toBe(true)
  })

  it('gives up on a server that does not answer, and ends the request', async () => {
    await openNew()
    server.auth.welcome = silent
    fireEvent.click(button(START))
    await pass(SIGN_IN_ANSWER_MS)
    expect(shows(CANT_START)).toBe(true)
    expect(sent('/api/auth/welcome')[0]?.[1]?.signal?.aborted).toBe(true)
    expect(isOff(button(START))).toBe(false)
  })

  it('worked and the answer was lost: pressed again, the app opens', async () => {
    await openNew()
    server.auth.welcome = () => {
      server.status = sessionAnswer(ANA, APPLE)
      return down()
    }
    await press(START)
    expect(shows(CANT_START)).toBe(true)
    server.auth.welcome = ok
    await press(START)
    expect(shows(mark(ANA))).toBe(true)
  })

  it('worked and nobody says who is signed in: stays, says so, and opens on the next press', async () => {
    await openNew()
    server.auth.welcome = () => {
      server.status = silent
      return ok()
    }
    fireEvent.click(button(START))
    await pass(ACCESS_ANSWER_MS)
    expect(isScreen()).toBe(true)
    expect(shows(CANT_START)).toBe(true)
    expect(isOff(button(START))).toBe(false)
  })

  it('loaded again in the middle, the page opens on whatever became of it', async () => {
    const view = await openNew()
    const held = slow()
    server.auth.welcome = held.ask
    fireEvent.click(button(START))
    view.unmount()
    server.status = sessionAnswer(ANA, APPLE)
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    expect(isScreen()).toBe(false)
    expect(shows(mark(ANA))).toBe(true)
  })

  it('is off with no network, and so is signing out, with a line that says why', async () => {
    await openNew()
    setOnline(false)
    act(() => void window.dispatchEvent(new Event('offline')))
    await pass()
    expect(screen.getByRole('status')).toHaveTextContent(OFFLINE_START.join(' '))
    await press(START)
    await press(SIGN_OUT)
    expect(sent('/api/auth/welcome')).toHaveLength(0)
    expect(sent('/api/auth/sign-out')).toHaveLength(0)
    setOnline(true)
    act(() => void window.dispatchEvent(new Event('online')))
    await pass(1000)
    expect(isOff(button(START))).toBe(false)
  })

  it.each([
    ['ran out', ranOut, reasonLine('ran-out')],
    ['was ended elsewhere', ended, reasonLine('unsaid')],
  ])('when the session %s, shows where to sign in and why', async (_, answer, line) => {
    await openNew()
    server.auth.welcome = answer
    server.status = answer
    await press(START)
    expect(screen.getByRole('heading', { name: SIGN_IN_HEADING })).toBeInTheDocument()
    expect(shows(line)).toBe(true)
  })

  it('never starts a ledger for somebody who has signed in from another tab since', async () => {
    await openNew()
    noteAccountHere(BEN)
    server.status = newcomer(BEN)
    await press(START)
    expect(sent('/api/auth/welcome')).toHaveLength(0)
    expect(loadedAgain()).toBe(1)
  })

  it('nor while somebody is signing in there, when the cookie may be theirs already', async () => {
    await openNew()
    localStorage.setItem('keel:signing-in', `${Date.now()} ${ANA}`)
    await press(START)
    expect(sent('/api/auth/welcome')).toHaveLength(0)
  })
})

describe('a ledger started somewhere else', () => {
  it.each([
    ['looked at again', () => document.dispatchEvent(new Event('visibilitychange'))],
    [
      'brought back by the back button',
      () => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })),
    ],
  ])('opens here too when the page is %s', async (_, look) => {
    await openNew()
    server.status = sessionAnswer(ANA, APPLE)
    act(() => void look())
    await pass()
    expect(isScreen()).toBe(false)
    expect(shows(mark(ANA))).toBe(true)
  })

  it('is not asked about by a page that is only shown, or hidden', async () => {
    await openNew()
    const before = asked()
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    act(() => void window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false })))
    await pass()
    expect(asked()).toBe(before)
    vi.restoreAllMocks()
  })
})

describe('signing out of it', () => {
  it('goes to the sign-in screen, which says so and does not send them back to the button they just pressed', async () => {
    await openNew()
    server.auth['sign-out'] = () => {
      server.status = ended
      return ok()
    }
    await press(SIGN_OUT)
    expect(screen.getByRole('heading', { name: SIGN_IN_HEADING })).toBeInTheDocument()
    expect(shows(reasonLine('signed-out'))).toBe(true)
    expect(shows(FIRST_TIME)).toBe(true)
    expect(accountHere()).toBe('')
  })

  it('names the button of the ledger that was opened here before, when there is one', async () => {
    noteLastProvider('google')
    await openNew()
    server.auth['sign-out'] = ok
    server.status = newcomer()
    await press(SIGN_OUT)
    expect(shows(lastTime('google'))).toBe(true)
  })

  it('that does not get through says that they are still signed in', async () => {
    await openNew()
    server.auth['sign-out'] = down
    await press(SIGN_OUT)
    expect(shows(STILL_SIGNED_IN)).toBe(true)
    expect(isOff(button(START))).toBe(false)
    const held = slow()
    server.auth['sign-out'] = held.ask
    await press(SIGN_OUT)
    expect(isOff(button(SIGNING_OUT))).toBe(true)
    expect(isOff(button(START))).toBe(true)
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('shows where to sign in when the session was over already, or is someone else’s by now', async () => {
    const view = await openNew()
    server.auth['sign-out'] = ranOut
    server.status = ranOut
    await press(SIGN_OUT)
    expect(screen.getByRole('heading', { name: SIGN_IN_HEADING })).toBeInTheDocument()
    view.unmount()
    localStorage.clear()
    await openNew()
    noteAccountHere(BEN)
    server.status = newcomer(BEN)
    server.auth['sign-out'] = vi.fn(ok)
    await press(SIGN_OUT)
    expect(server.auth['sign-out']).not.toHaveBeenCalled()
    expect(loadedAgain()).toBe(1)
  })
})

describe('which button is remembered', () => {
  it('is the one of a sign-in that has a ledger: not before it is started, and then at once', async () => {
    await openNew()
    expect(lastProvider()).toBeNull()
    await press(START)
    expect(lastProvider()).toBe('apple')
  })

  it('is not worked out for somebody with two ways in, who may have used either', async () => {
    noteLastProvider('apple')
    server.status = sessionAnswer(ANA, {
      signIns: [
        { provider: 'google', email: null },
        { provider: 'apple', email: null },
      ],
    })
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    expect(lastProvider()).toBe('apple')
  })
})

describe('what else is on the device', () => {
  it('a copy of whoever was here before goes, as when any other person signs in', async () => {
    await visit(server, BEN)
    await openNew()
    await pass(100)
    expect(savedKeys(server)).toEqual([])
    expect(shows(mark(BEN))).toBe(false)
  })

  it('nothing opens with no network: there is nothing of theirs to show', async () => {
    const view = await openNew()
    view.unmount()
    setOnline(false)
    server.status = down
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    expect(isScreen()).toBe(false)
    expect(shows(mark(ANA))).toBe(false)
  })
})

describe('who never sees it', () => {
  it('somebody with a ledger, whatever address they open', async () => {
    window.history.replaceState(null, '', '/welcome')
    server.status = sessionAnswer(ANA)
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    expect(isScreen()).toBe(false)
    expect(shows(mark(ANA))).toBe(true)
    window.history.replaceState(null, '', '/')
  })

  it('anybody at the old address, even if its answer said so', async () => {
    server.status = () => Promise.resolve(json({ status: 'allowed', email: OWNER, isNew: true }))
    const odd = openGate(appSource(ledgerOf(OWNER)))
    await pass()
    expect(isScreen()).toBe(false)
    expect(shows(mark(OWNER))).toBe(true)
    odd.unmount()
    server.status = accessAnswer(OWNER)
    openGate(appSource(ledgerOf(OWNER)))
    await pass()
    expect(isScreen()).toBe(false)
    expect(lastProvider()).toBeNull()
  })
})
