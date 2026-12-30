/**
 * Signing in again over the app, on a host of the app's own sign-in. The breaking cases come first: two people and one
 * copy, in the orders a slow server, a page that is loaded again and a second tab can put them in. Then the sheet, the
 * change that was not saved, and what went wrong with a sign-in that came back.
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accountHere, lastSignedIn, noteAccountHere, noteSignInOver, noteSigningIn } from '#src/data/accountHere.ts'
import { ACCESS_ANSWER_MS, SIGN_IN_ANSWER_MS } from '#src/data/answerLimits.ts'
import { NOT_SAVED, noteKeyInDoubt, req, STILL_UNSURE } from '#src/data/apiClient.ts'
import { REQUEST_KEY_HEADER } from '#src/domain/data/requestKey.ts'
import { appSource } from '#src/testing/appSource.ts'
import {
  ANA,
  BEN,
  OWNER,
  accessAnswer,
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
import { CANT_REACH } from '#src/boot/startMessages.ts'
import { PART_WAIT_MS } from '../components/ChunkBoundary'
import { KEYBOARD_OPEN_ATTR } from '../hooks/useKeyboardOpen'
import { useHoldUpdateReload } from '../hooks/updateReloadHold'
import { LeaveGuardProvider } from '../nav/LeaveGuardProvider'
import { useUnsavedWork, type UnsavedWork } from '../nav/leaveGuardContext'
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

const EDITS: UnsavedWork = { name: 'Path A', detached: false, canSave: true, saving: false }

/** Stands for Goals with edits that are not saved, which no form holds. */
function GoalsEdits() {
  useUnsavedWork(EDITS)
  return null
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

  it('leaves unsaved edits in Goals as they are in another tab too, where no form is open', async () => {
    await visit(server, ANA)
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    const goals = render(<GoalsEdits />, { wrapper: LeaveGuardProvider })
    otherTab(cutOff)
    server.status = ranOut
    await later(SIGN_IN_ANSWER_MS + 1000)
    expect(canAdd()).toBe(true)
    goals.unmount()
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

  it('and never says meanwhile that the server could not be reached, however long its data takes', async () => {
    const source = await onCopy()
    const read = source.readReferencePart.bind(source)
    let arrive = () => undefined as void
    const held = new Promise<void>((resolve) => (arrive = resolve))
    source.readReferencePart = (...args) => held.then(() => read(...args))
    const said: string[] = []
    const looks = new MutationObserver(() => {
      if (shows(/Couldn't reach the server/)) said.push(document.body.textContent)
    })
    looks.observe(document.body, { childList: true, subtree: true, characterData: true })
    server.status = sessionAnswer(ANA)
    otherTab(() => noteSignInOver(true))
    await pass(1000)
    expect(shows(ENDED)).toBe(false)
    expect(canAdd()).toBe(false)
    arrive()
    await pass(1000)
    looks.disconnect()
    expect(canAdd()).toBe(true)
    expect(said).toEqual([])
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

  it('draws a logo that did not come from a new picture, and one that did from the same', async () => {
    const natural = vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(40)
    vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true)
    const reopened = async () => {
      fireEvent.click(screen.getByRole('button', { name: NOT_NOW }))
      await pass(1000)
      await openSheet()
      return logos()
    }
    const logos = () => [...sheet()!.querySelectorAll<HTMLImageElement>('[data-provider] img')]
    await onCopy()
    await openSheet()
    const first = logos()
    expect(first).toHaveLength(2)
    const again = await reopened()
    again.forEach((logo, i) => expect(logo).toBe(first[i]))
    natural.mockReturnValue(0)
    const anew = await reopened()
    expect(anew).toHaveLength(2)
    anew.forEach((logo, i) => {
      expect(logo).not.toBe(first[i])
      expect([logo.src, logo.className, logo.alt]).toEqual([first[i]!.src, first[i]!.className, ''])
    })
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

  it('whose file does not come, with no failure, says so after a while, and is asked for anew with each press', async () => {
    await onCopy()
    const never = new Promise(() => undefined)
    const waiting = vi.spyOn(signInAgainSheet, 'Component').mockImplementation(() => {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- how a part on its way tells React to wait
      throw never
    })
    fireEvent.click(again()!)
    await pass(PART_WAIT_MS - 100)
    expect(shows(CANT_REACH)).toBe(false)
    await pass(200)
    expect(shows(CANT_REACH)).toBe(true)
    expect(sheet()).toBeNull()
    expect(again()).not.toBeNull()
    waiting.mockRestore()
    fireEvent.click(again()!)
    await pass(500)
    expect(sheet()).not.toBeNull()
  })
})

describe('the sheet is fetched before it is needed', () => {
  it('once the app is open on a session that is live', async () => {
    const fetched = vi.spyOn(signInAgainSheet, 'prefetch')
    server.status = sessionAnswer(ANA)
    openGate(appSource(ledgerOf(ANA)))
    expect(fetched).not.toHaveBeenCalled()
    await pass()
    expect(canAdd()).toBe(true)
    expect(fetched).toHaveBeenCalledOnce()
  })

  it('and never at the old address', async () => {
    const fetched = vi.spyOn(signInAgainSheet, 'prefetch')
    server.status = accessAnswer(OWNER)
    openGate(appSource(ledgerOf(OWNER)))
    await pass()
    expect(canAdd()).toBe(true)
    expect(fetched).not.toHaveBeenCalled()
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

describe('a change made once the session had run out', () => {
  async function refusedSave(key = 'a-key') {
    await visit(server, ANA)
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    server.other = ranOut
    let said = ''
    await act(async () => {
      const headers = { [REQUEST_KEY_HEADER]: key }
      await req('/api/expenses/transactions', { method: 'POST', headers }).catch((e: Error) => (said = e.message))
    })
    await pass()
    return said
  }

  it('says that it was not saved, with the way back in, and leaves the app and what is typed as they are', async () => {
    expect(await refusedSave()).toBe(NOT_SAVED)
    expect(screen.getByRole('button', { name: `${SIGN_IN_AGAIN}: ${NOT_SAVED}` })).toBeInTheDocument()
    expect(canAdd()).toBe(true)
    expect(shows(ENDED)).toBe(false)
    // Over an open sheet, which makes room for it.
    const [said] = screen.getAllByRole('status').filter((el) => el.textContent.includes(NOT_SAVED))
    expect(said!.className).not.toMatch(/underSheets/)
    expect(document.documentElement).toHaveAttribute('data-notice-over-sheets')
  })

  it('does not say so of one that was sent before and got no answer then, which may be saved', async () => {
    noteKeyInDoubt('sent-before', true)
    await refusedSave('sent-before')
    noteKeyInDoubt('sent-before', false)
    expect(shows(STILL_UNSURE.split('\n')[1]!)).toBe(true)
    expect(shows(NOT_SAVED)).toBe(false)
    const [said] = screen.getAllByRole('status').filter((el) => el.textContent.includes('may already be saved'))
    expect(said!.className).not.toMatch(/underSheets/)
  })

  it('a read that is refused the same way says nothing of saving', async () => {
    await visit(server, ANA)
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    server.other = ranOut
    await act(async () => {
      await expect(req('/api/expenses/usage')).rejects.toThrow('Not authenticated')
    })
    expect(shows(NOT_SAVED)).toBe(false)
  })

  it('the sheet warns of an open form, and Not now goes back to it', async () => {
    await refusedSave()
    const form = render(<OpenForm />)
    // As a browser does on a press. The button goes with its notice, so the keyboard has nowhere to go back to.
    again()!.focus()
    fireEvent.click(again()!)
    await pass(500)
    expect(shows(AGAIN_LOSES_FORM)).toBe(true)
    // The app was live: nothing on the screen is a saved copy.
    expect(shows(AGAIN_WHY)).toBe(false)
    expect(shows(NOT_SAVED)).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: NOT_NOW }))
    await pass()
    expect(shows(NOT_SAVED)).toBe(true)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'In the form' }))
    form.unmount()
  })

  it('is no longer said once the same person has signed in from another tab, and the app goes on', async () => {
    await refusedSave()
    server.other = () => Promise.resolve(json({}))
    otherTab(() => noteSignInOver(true))
    await pass()
    expect(shows(NOT_SAVED)).toBe(false)
    expect(document.documentElement).not.toHaveAttribute('data-notice-over-sheets')
    expect(canAdd()).toBe(true)
    expect(loadedAgain()).toBe(0)
  })

  it('is no longer said once the server has taken a change, whatever became of asking who is signed in', async () => {
    await refusedSave()
    server.status = refused(500)
    otherTab(() => noteSignInOver(true))
    await pass()
    expect(shows(NOT_SAVED)).toBe(true)
    server.other = () => Promise.resolve(json({}))
    await act(async () => void (await req('/api/expenses/transactions', { method: 'POST' })))
    expect(shows(NOT_SAVED)).toBe(false)
  })

  it('puts a phone’s keyboard away, which would cover it, and leaves the field alone where there is none', async () => {
    await refusedSave()
    const form = render(<input aria-label="amount" />)
    const save = () =>
      act(async () => {
        await req('/api/expenses/transactions', { method: 'POST' }).catch(() => undefined)
      })
    const field = screen.getByLabelText('amount')
    field.focus()
    await save()
    expect(document.activeElement).toBe(field)
    document.documentElement.toggleAttribute(KEYBOARD_OPEN_ATTR, true)
    await save()
    expect(document.activeElement).not.toBe(field)
    document.documentElement.removeAttribute(KEYBOARD_OPEN_ATTR)
    form.unmount()
  })

  it('gives way to the notice over the copy when a refresh hears the same', async () => {
    await refusedSave()
    server.status = ranOut
    fireEvent.click(screen.getByRole('button', { name: 'Refresh data' }))
    await pass(1000)
    expect(shows(NOT_SAVED)).toBe(false)
    expect(shows(ENDED)).toBe(true)
    expect(canAdd()).toBe(false)
  })
})
