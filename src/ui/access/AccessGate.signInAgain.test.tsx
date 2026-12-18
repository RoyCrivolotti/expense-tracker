/**
 * Signing in again over the app, on a host of the app's own sign-in. The breaking cases come first: two people and one
 * copy, in the orders a slow server, a page that is loaded again and a second tab can put them in. Then the sheet,
 * and what went wrong with a sign-in that came back.
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accountHere, lastSignedIn, noteAccountHere, noteSignInOver, noteSigningIn } from '#src/data/accountHere.ts'
import { ACCESS_ANSWER_MS, SIGN_IN_ANSWER_MS } from '#src/data/answerLimits.ts'
import { req } from '#src/data/apiClient.ts'
import { appSource } from '#src/testing/appSource.ts'
import {
  ANA,
  BEN,
  canAdd,
  down,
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
import { installInstantDigest } from '#src/testing/instantDigest.ts'
import { useHoldUpdateReload } from '../hooks/updateReloadHold'
import { SIGN_IN_AGAIN, SIGN_IN_ENDED } from './signInEnded'
import { signInAgainSheet } from './signInAgainChunk'
import { arrivalShown, takeSignInArrival } from './signInArrival'
import { makeVerifier, startSignIn } from './signInFlow'
import { AGAIN_LOSES_FORM, AGAIN_WHY, NOT_NOW, OFFLINE_SENTENCES, opening, problemLine } from './signInWords'

const server = installServer()
installInstantDigest()
beforeEach(() => {
  sessionStorage.clear()
  arrivalShown()
})
afterEach(() => void vi.restoreAllMocks())

const [ENDED] = SIGN_IN_ENDED.split('\n') as [string, string]
const sheet = () => screen.queryByRole('dialog', { name: SIGN_IN_AGAIN })
const again = () => screen.queryByRole('button', { name: new RegExp(`^${SIGN_IN_AGAIN}:`) })
const provider = (name: string) => screen.getByRole('button', { name: `Continue with ${name}` })
const isOff = (button: HTMLElement) => button.getAttribute('aria-disabled') === 'true'

/** Another tab of the browser changes what the tabs share, and this one is told as a browser tells it. */
const otherTab = (change: () => void) =>
  act(() => {
    change()
    window.dispatchEvent(new StorageEvent('storage', {}))
  })

/** Ana's copy is open here, her session has run out, and the notice says so. */
async function onCopy() {
  await visit(server, ANA)
  server.status = ranOut
  const source = appSource(ledgerOf(ANA))
  openGate(source)
  await pass()
  expect(shows(mark(ANA))).toBe(true)
  expect(canAdd()).toBe(false)
  return source
}

async function openSheet() {
  fireEvent.click(again()!)
  await pass(500)
  expect(sheet()).not.toBeNull()
}

/** Comes back from the provider with `fragment`, in a page loaded anew. */
async function backFromProvider(fragment = `signed-in=${makeVerifier()}`) {
  void startSignIn('google', undefined, () => undefined)
  await pass()
  takeSignInArrival({ hash: `#${fragment}`, origin: window.location.origin, pathname: '/', search: '' }, window.history)
}

/** Stands for a form: what holds typing takes this hold, and is drawn where it can be looked for. */
function OpenForm() {
  useHoldUpdateReload()
  return (
    <div role="dialog" aria-modal="true" aria-label="form">
      <button type="button">In the form</button>
    </div>
  )
}

/** The clock of the timers and the one the marks are written by, moved together. */
async function later(ms: number) {
  const now = Date.now()
  vi.spyOn(Date, 'now').mockReturnValue(now + ms)
  await pass(ms)
}

describe('two people and one copy', () => {
  it('a page loaded again while the sign-in was being finished does not open the copy of the one before', async () => {
    await visit(server, ANA)
    // The cookie may be Ben's already; the page that would have written it down is gone.
    noteSigningIn()
    server.status = silent
    openGate(appSource(ledgerOf(ANA)))
    await pass(ACCESS_ANSWER_MS + 5000)
    expect(accountHere()).toBe(ANA)
    expect(shows(mark(ANA))).toBe(false)
  })

  it('nor does one whose note of who was signed in is gone, while the copy is not', async () => {
    await visit(server, ANA)
    localStorage.clear()
    noteSigningIn()
    server.status = down
    openGate(appSource(ledgerOf(ANA)))
    await pass(ACCESS_ANSWER_MS + 5000)
    expect(shows(mark(ANA))).toBe(false)
  })

  it('opens it again once the server says that nobody is signed in after all', async () => {
    await visit(server, ANA)
    noteSigningIn()
    server.status = ranOut
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    expect(shows(mark(ANA))).toBe(true)
    expect(shows(ENDED)).toBe(true)
  })

  it('a tab open on the copy takes it off the screen at once when another signs someone else in', async () => {
    await onCopy()
    const held = slow()
    server.status = held.ask
    otherTab(() => {
      noteAccountHere(BEN)
      noteSignInOver(true)
    })
    expect(shows(mark(ANA))).toBe(false)
    await pass(ACCESS_ANSWER_MS + 5000)
    expect(shows(mark(ANA))).toBe(false)
    held.answer(sessionAnswer(BEN))
    await pass(1000)
    expect(savedKeys(server)).not.toContain(`ledger:${ANA}`)
  })

  it('a live tab sends nothing while another is signing someone in', async () => {
    await visit(server, ANA)
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    vi.mocked(fetch).mockClear()
    otherTab(() => noteSigningIn())
    await act(async () => {
      await expect(req('/api/expenses/transactions', { method: 'POST' })).rejects.toThrow()
    })
    expect(fetch).not.toHaveBeenCalled()
    expect(canAdd()).toBe(true)
  })
})

describe('a sign-in whose tab was closed before it had heard', () => {
  /** Ana signs in again and the tab goes: her cookie is new, and what it wrote down is not this tab's. */
  const cutOff = () => {
    noteSigningIn()
    sessionStorage.clear()
  }

  it('lets the same person in by itself once no tab can still be finishing it, and shows no error until then', async () => {
    await visit(server, ANA)
    cutOff()
    server.status = sessionAnswer(ANA)
    openGate(appSource(ledgerOf(ANA)))
    await pass(SIGN_IN_ANSWER_MS / 2)
    expect(shows(mark(ANA))).toBe(false)
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    await later(SIGN_IN_ANSWER_MS)
    expect(canAdd()).toBe(true)
  })

  it('or as soon as the tab turns out to have been there, and has finished', async () => {
    await visit(server, ANA)
    cutOff()
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    expect(canAdd()).toBe(false)
    otherTab(() => noteSignInOver(true))
    await pass(100)
    expect(canAdd()).toBe(true)
  })

  it('asks again for as long as the server does not answer', async () => {
    await visit(server, ANA)
    cutOff()
    server.status = down
    openGate(appSource(ledgerOf(ANA)))
    await later(SIGN_IN_ANSWER_MS + 1000)
    server.status = sessionAnswer(ANA)
    await later(SIGN_IN_ANSWER_MS)
    expect(canAdd()).toBe(true)
  })

  it('brings a tab left open on the copy back to life, and says so to the others', async () => {
    await onCopy()
    server.status = sessionAnswer(ANA)
    otherTab(cutOff)
    await later(SIGN_IN_ANSWER_MS + 1000)
    expect(canAdd()).toBe(true)
    expect(lastSignedIn()).not.toBeNull()
  })

  it('but closes the app under a form for someone the server refuses', async () => {
    await visit(server, ANA)
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    const form = render(<OpenForm />)
    otherTab(cutOff)
    server.status = refused(403)
    await later(SIGN_IN_ANSWER_MS + 1000)
    expect(shows(mark(ANA))).toBe(false)
    form.unmount()
  })

  it('leaves a form open in another tab as it is when nobody is signed in, and its Save goes out again', async () => {
    await visit(server, ANA)
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    const form = render(<OpenForm />)
    otherTab(cutOff)
    server.status = ranOut
    await later(SIGN_IN_ANSWER_MS + 1000)
    expect(canAdd()).toBe(true)
    server.other = () => Promise.resolve(json({}))
    await act(async () => {
      await expect(req('/api/expenses/transactions', { method: 'POST' })).resolves.toEqual({})
    })
    form.unmount()
  })
})

describe('the same person signs in again from another tab', () => {
  it('a tab open on the copy comes back to life where it is, with nothing pressed', async () => {
    const source = await onCopy()
    server.status = sessionAnswer(ANA)
    otherTab(() => noteSignInOver(true))
    await pass(1000)
    expect(canAdd()).toBe(true)
    expect(shows(ENDED)).toBe(false)
    expect(source.calls).toContain('reference')
    expect(loadedAgain()).toBe(0)
  })

  it('one that was asleep does when it is looked at', async () => {
    await onCopy()
    server.status = sessionAnswer(ANA)
    noteSignInOver(true)
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    await pass(1000)
    expect(canAdd()).toBe(true)
  })

  it('closes a sheet that is open there', async () => {
    await onCopy()
    await openSheet()
    server.status = sessionAnswer(ANA)
    otherTab(() => noteSignInOver(true))
    await pass(1000)
    expect(sheet()).toBeNull()
    expect(canAdd()).toBe(true)
  })

  it('asks nothing for any other change another tab makes', async () => {
    await onCopy()
    const asked = vi.fn(ranOut)
    server.status = asked
    otherTab(() => localStorage.setItem('exp-theme', 'dark'))
    await pass()
    expect(asked).not.toHaveBeenCalled()
  })
})

describe('the sheet', () => {
  it('opens over the copy from the notice, with the two buttons, and goes nowhere by itself', async () => {
    await onCopy()
    await openSheet()
    expect(shows(AGAIN_WHY)).toBe(true)
    expect(shows(AGAIN_LOSES_FORM)).toBe(false)
    expect(isOff(provider('Apple'))).toBe(false)
    expect(isOff(provider('Google'))).toBe(false)
    expect(shows(mark(ANA))).toBe(true)
    expect(fetch).not.toHaveBeenCalledWith('/api/auth/start', expect.anything())

    fireEvent.click(screen.getByRole('button', { name: NOT_NOW }))
    await pass()
    expect(sheet()).toBeNull()
    expect(shows(ENDED)).toBe(true)
  })

  it('keeps the buttons off until it has come in', async () => {
    await onCopy()
    let arrived = () => undefined as void
    const finished = new Promise<void>((resolve) => (arrived = resolve))
    Element.prototype.getAnimations = () => [{ finished } as unknown as Animation]
    try {
      fireEvent.click(again()!)
      await pass()
      expect(isOff(provider('Google'))).toBe(true)
      arrived()
      await pass()
      expect(isOff(provider('Google'))).toBe(false)
    } finally {
      Reflect.deleteProperty(Element.prototype, 'getAnimations')
    }
  })

  it('and while the window still changes size, as it does when a keyboard goes', async () => {
    const seen = Object.assign(new EventTarget(), { height: window.innerHeight - 300, offsetTop: 0 })
    vi.stubGlobal('visualViewport', seen)
    await onCopy()
    fireEvent.click(again()!)
    await act(() => vi.advanceTimersByTimeAsync(200))
    expect(isOff(provider('Google'))).toBe(true)
    seen.height = window.innerHeight
    act(() => void seen.dispatchEvent(new Event('resize')))
    await act(() => vi.advanceTimersByTimeAsync(390))
    expect(isOff(provider('Google'))).toBe(true)
    await act(() => vi.advanceTimersByTimeAsync(20))
    expect(isOff(provider('Google'))).toBe(false)
  })

  it('says it is offline, stays, and turns its buttons off', async () => {
    await onCopy()
    await openSheet()
    setOnline(false)
    act(() => void window.dispatchEvent(new Event('offline')))
    await pass()
    expect(sheet()).toHaveTextContent(OFFLINE_SENTENCES.join(' '))
    expect(isOff(provider('Apple'))).toBe(true)
  })

  it('says what went wrong with a press, in the same place as the screen does', async () => {
    await onCopy()
    await openSheet()
    server.auth.start = () => Promise.resolve(json({}, 429))
    fireEvent.click(provider('Google'))
    expect(shows(opening('google'))).toBe(true)
    await pass()
    expect(sheet()).toHaveTextContent(problemLine({ line: 'too-many' }))
    expect(isOff(provider('Google'))).toBe(false)
  })

  it('lets a button go when the person chose to stay on a page that asked', async () => {
    await onCopy()
    await openSheet()
    server.auth.start = silent
    fireEvent.click(provider('Google'))
    const leaving = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(leaving)
    await pass(1500)
    expect(isOff(provider('Google'))).toBe(true)
    const asks = (event: Event) => event.preventDefault()
    window.addEventListener('beforeunload', asks, { capture: true })
    window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
    window.removeEventListener('beforeunload', asks, { capture: true })
    await pass(1500)
    expect(isOff(provider('Google'))).toBe(false)
  })

  it('that cannot be loaded says so and leaves the notice', async () => {
    await onCopy()
    const broken = vi.spyOn(signInAgainSheet, 'Component').mockImplementation(() => {
      throw new Error('Failed to fetch dynamically imported module')
    })
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    fireEvent.click(again()!)
    await pass()
    expect(sheet()).toBeNull()
    expect(shows(problemLine({ line: 'unreachable' }))).toBe(true)
    expect(shows(ENDED)).toBe(true)
    broken.mockRestore()
    quiet.mockRestore()
  })
})

describe('a sign-in that came back with a problem, where a copy opens', () => {
  it('opens the sheet on it, and once closed it is not said again', async () => {
    await visit(server, ANA)
    await backFromProvider('sign-in-error=cancelled')
    server.status = ranOut
    openGate(appSource(ledgerOf(ANA)))
    await pass(500)
    expect(shows(mark(ANA))).toBe(true)
    expect(sheet()).toHaveTextContent(problemLine({ line: 'cancelled' }))

    fireEvent.click(screen.getByRole('button', { name: NOT_NOW }))
    await pass()
    expect(sheet()).toBeNull()
    await openSheet()
    expect(sheet()).not.toHaveTextContent(problemLine({ line: 'cancelled' }))
  })

  it('says nothing to someone who is signed in all the same', async () => {
    await visit(server, ANA)
    await backFromProvider('sign-in-error=cancelled')
    openGate(appSource(ledgerOf(ANA)))
    await pass(500)
    expect(canAdd()).toBe(true)
    expect(sheet()).toBeNull()
  })
})
