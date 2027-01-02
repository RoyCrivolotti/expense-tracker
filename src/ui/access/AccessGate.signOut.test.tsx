/**
 * Signing out from Settings, Account, on a host of the app's own sign-in, through the whole app. The breaking cases come
 * first: a server that does not answer, another person signed in by then, and a message or a decision that outlives the
 * person it is about.
 */
import { act, fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { accountHere, noteAccountHere } from '#src/data/accountHere.ts'
import { SIGN_IN_ANSWER_MS } from '#src/data/answerLimits.ts'
import { NOT_SAVED } from '#src/data/apiClient.ts'
import { appSource } from '#src/testing/appSource.ts'
import {
  ANA,
  BEN,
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
} from '#src/testing/gateHarness.tsx'
import { useReviewCore, type ReviewCore } from '../capture/reviewContext'
import { useToast, type ToastApi } from '../hooks/useToast'
import {
  APPLE_HIDES,
  CANCEL,
  EVERYWHERE_CAPTURE,
  EVERYWHERE_POINTS,
  EVERYWHERE_TITLE,
  OFFLINE_SIGN_OUT,
  SIGNED_IN,
  SIGNED_IN_AS,
  SIGNING_OUT,
  SIGN_OUT,
  SIGN_OUT_EVERYWHERE,
  STILL_SIGNED_IN,
  STILL_SIGNED_IN_EVERYWHERE,
  signedInOn,
} from '../settings/sessionWords'
import { SIGN_IN_HEADING, reasonLine } from './signInWords'

const server = installServer()
const ok = () => Promise.resolve(json({ ok: true }))
const button = (name: string) => screen.getByRole('button', { name })
const isOff = (each: HTMLElement) => each.getAttribute('aria-disabled') === 'true'
const question = () => screen.queryByRole('alertdialog', { name: EVERYWHERE_TITLE })
const sent = (path: string) =>
  (vi.mocked(fetch).mock.calls as [string, RequestInit?][]).filter(([url]) => url === path).map(([, init]) => init)

/** The toasts of the app that is open, as any part of it would show one, and what it holds for an Undo. */
let toasts: ToastApi
let review: ReviewCore
vi.mock('../components/KeepPlace', () => ({
  KeepPlace: () => {
    toasts = useToast()
    review = useReviewCore()!
    return null
  },
}))

async function openAccount(
  extra: Record<string, unknown> = {},
  status = sessionAnswer(ANA, extra),
) {
  server.status = status
  openGate(appSource(ledgerOf(ANA)))
  await pass()
  await goToAccount()
}

async function goToAccount() {
  fireEvent.click(screen.getAllByRole('button', { name: 'Settings' })[0]!)
  await pass()
  fireEvent.click(screen.getByRole('tab', { name: 'Account' }))
  await pass()
}

/** The server takes the session: from now on it says it was ended, and for what. */
const serverEnds = (code: string) => () => {
  server.status = () => Promise.resolve(json({ code }, 401, { 'WWW-Authenticate': 'Keel-Session-Ended' }))
  return ok()
}

describe('Sign out', () => {
  it.each([
    ['is not reached', down, [`ledger:${ANA}`, 'left']],
    ['fails', refused(500), [`ledger:${ANA}`]],
  ])('when the server %s, says that the person is still signed in, and removes nothing', async (_, answer, kept) => {
    await openAccount()
    server.auth['sign-out'] = answer
    fireEvent.click(button(SIGN_OUT))
    await pass()
    expect(shows(STILL_SIGNED_IN)).toBe(true)
    expect(accountHere()).toBe(ANA)
    expect(savedKeys(server)).toEqual(kept)
    expect(isOff(button(SIGN_OUT))).toBe(false)
  })

  it('says so too when no answer comes in time, and that it is at it until then', async () => {
    await openAccount()
    server.auth['sign-out'] = silent
    fireEvent.click(button(SIGN_OUT))
    await pass()
    expect(isOff(button(SIGNING_OUT))).toBe(true)
    expect(isOff(button(SIGN_OUT_EVERYWHERE))).toBe(true)
    fireEvent.click(button(SIGNING_OUT))
    expect(sent('/api/auth/sign-out')).toHaveLength(1)
    await pass(SIGN_IN_ANSWER_MS)
    expect(shows(STILL_SIGNED_IN)).toBe(true)
  })

  it('never ends the session of someone who has signed in from another tab since', async () => {
    await openAccount()
    noteAccountHere(BEN)
    server.status = sessionAnswer(BEN)
    server.auth['sign-out'] = vi.fn(ok)
    fireEvent.click(button(SIGN_OUT))
    await pass(100)
    expect(server.auth['sign-out']).not.toHaveBeenCalled()
    expect(accountHere()).toBe(BEN)
    expect(loadedAgain()).toBe(1)
  })

  it('nor takes their copy, when they signed in while it was on its way', async () => {
    await openAccount()
    const held = slow()
    server.auth['sign-out'] = held.ask
    fireEvent.click(button(SIGN_OUT))
    await pass()
    noteAccountHere(BEN)
    server.status = sessionAnswer(BEN)
    held.answer(ok)
    await pass(100)
    expect(accountHere()).toBe(BEN)
  })

  it('ends the session on the server first, and then takes everything off the device and the screen', async () => {
    await openAccount()
    localStorage.setItem(`expense:push-device:${ANA}`, 'a-device')
    const held = slow()
    server.auth['sign-out'] = held.ask
    fireEvent.click(button(SIGN_OUT))
    await pass()
    expect(savedKeys(server)).toEqual([`ledger:${ANA}`, 'left'])
    expect(shows(SIGN_IN_HEADING)).toBe(false)
    held.answer(serverEnds('signed-out'))
    await pass()
    expect(JSON.parse(sent('/api/auth/sign-out')[0]!.body as string)).toEqual({ pushDevice: 'a-device' })
    expect(shows(reasonLine('signed-out'))).toBe(true)
    expect(shows(mark(ANA))).toBe(false)
    expect(savedKeys(server)).toEqual([])
    expect(localStorage.getItem(`expense:push-device:${ANA}`)).toBeNull()
    expect(server.clearAppBadge).toHaveBeenCalled()
  })

  it('first sends a decision that still waits out its Undo, which no one could send afterwards', async () => {
    await openAccount()
    const order: string[] = []
    act(() =>
      review.decide('r1', 'Dismissed', 'dismiss it', () => {
        order.push('decision')
        return Promise.resolve()
      }),
    )
    server.auth['sign-out'] = () => {
      order.push('sign-out')
      return ok()
    }
    fireEvent.click(button(SIGN_OUT))
    await pass()
    expect(order).toEqual(['decision', 'sign-out'])
  })

  it('and waits for the server to have taken it', async () => {
    await openAccount()
    let taken = () => undefined as void
    act(() => review.decide('r1', 'Dismissed', 'dismiss it', () => new Promise<void>((resolve) => (taken = resolve))))
    server.auth['sign-out'] = vi.fn(ok)
    fireEvent.click(button(SIGN_OUT))
    await pass()
    expect(server.auth['sign-out']).not.toHaveBeenCalled()
    taken()
    await pass()
    expect(server.auth['sign-out']).toHaveBeenCalledOnce()
  })

  it('is done as well when the session had already run out, and takes the copy with it', async () => {
    await openAccount()
    server.auth['sign-out'] = ranOut
    server.status = ranOut
    fireEvent.click(button(SIGN_OUT))
    await pass()
    expect(shows(reasonLine('signed-out'))).toBe(true)
    expect(shows(NOT_SAVED)).toBe(false)
    expect(savedKeys(server)).toEqual([])
  })

  it('is done as well when it had been ended from another device', async () => {
    await openAccount()
    server.auth['sign-out'] = ended
    server.status = ended
    fireEvent.click(button(SIGN_OUT))
    await pass()
    expect(shows(SIGN_IN_HEADING)).toBe(true)
    expect(savedKeys(server)).toEqual([])
  })
})

describe('what is said of one person’s ledger', () => {
  it('goes with them, held or passing, and nothing more of it comes after', async () => {
    await openAccount()
    act(() => {
      toasts.showToast('Dismissed Corner cafe', 'success', undefined, { heldAs: 'review:1' })
      toasts.showToast('Deleted Corner cafe')
    })
    expect(shows('Dismissed Corner cafe')).toBe(true)
    server.auth['sign-out'] = serverEnds('signed-out')
    fireEvent.click(button(SIGN_OUT))
    await pass()
    expect(shows(/Corner cafe/)).toBe(false)
    act(() => toasts.showToast('Couldn’t dismiss Corner cafe', 'error'))
    expect(shows(/Corner cafe/)).toBe(false)
  })

  it('stays as it was at the old address', async () => {
    server.status = accessAnswer(OWNER)
    openGate(appSource(ledgerOf(OWNER)))
    await pass()
    act(() => toasts.showToast('Deleted Corner cafe'))
    server.status = refused(403)
    fireEvent.click(screen.getByRole('button', { name: 'Refresh data' }))
    const said = toasts
    await pass()
    act(() => said.showToast('Deleted another'))
    expect(shows('Deleted another')).toBe(true)
  })
})

describe('Sign out everywhere', () => {
  it('asks first, and Cancel sends nothing', async () => {
    server.other = () => Promise.resolve(json({ keys: [], recommendations: [], next: null, openCount: 0 }))
    await openAccount({ sessions: 3 })
    expect(shows(signedInOn(3))).toBe(true)
    fireEvent.click(button(SIGN_OUT_EVERYWHERE))
    await pass()
    expect(
      within(question()!)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([...EVERYWHERE_POINTS])
    fireEvent.click(button(CANCEL))
    await pass()
    expect(question()).toBeNull()
    expect(sent('/api/auth/sign-out-everywhere')).toEqual([])
  })

  it('tells someone whose Shortcut sends payments that they keep coming in', async () => {
    server.other = () =>
      Promise.resolve(json({ keys: [{ keyId: 'k' }], recommendations: [], next: null, openCount: 0 }))
    await openAccount()
    fireEvent.click(button(SIGN_OUT_EVERYWHERE))
    await pass()
    expect(question()).toHaveTextContent(EVERYWHERE_CAPTURE)
  })

  it.each([
    ['cannot be read', refused(500)],
    ['has not come yet', silent],
  ])('tells it as well when the list of their keys %s, and opens at once', async (_, keys) => {
    const others = server.other
    await openAccount()
    const asked = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation((url, init) => (url === '/api/capture-keys' ? keys() : asked(url, init)))
    server.other = others
    fireEvent.click(screen.getByRole('tab', { name: 'Data' }))
    await pass()
    fireEvent.click(screen.getByRole('tab', { name: 'Account' }))
    await pass()
    fireEvent.click(button(SIGN_OUT_EVERYWHERE))
    expect(question()).toHaveTextContent(EVERYWHERE_CAPTURE)
  })

  const confirm = async () => {
    fireEvent.click(button(SIGN_OUT_EVERYWHERE))
    await pass()
    fireEvent.click(within(question()!).getByRole('button', { name: SIGN_OUT_EVERYWHERE }))
    await pass()
  }

  it('ends every session and says so on the sign-in screen', async () => {
    await openAccount()
    server.auth['sign-out-everywhere'] = serverEnds('everywhere')
    await confirm()
    expect(shows(reasonLine('everywhere'))).toBe(true)
    expect(question()).toBeNull()
    expect(savedKeys(server)).toEqual([])
  })

  it('stays with the question and says so when it did not get through', async () => {
    await openAccount()
    server.auth['sign-out-everywhere'] = down
    await confirm()
    expect(question()).toHaveTextContent(STILL_SIGNED_IN_EVERYWHERE)
    expect(shows(STILL_SIGNED_IN)).toBe(false)
    expect(accountHere()).toBe(ANA)
  })

  it('cannot be cancelled or sent twice while it is on its way', async () => {
    await openAccount()
    server.auth['sign-out-everywhere'] = silent
    await confirm()
    fireEvent.click(button(CANCEL))
    fireEvent.click(within(question()!).getByRole('button', { name: SIGN_OUT_EVERYWHERE }))
    await pass()
    expect(question()).not.toBeNull()
    expect(sent('/api/auth/sign-out-everywhere')).toHaveLength(1)
  })

  it('does not claim to have ended the others when the session here had run out', async () => {
    await openAccount()
    server.auth['sign-out-everywhere'] = ranOut
    server.status = ranOut
    await confirm()
    expect(shows(reasonLine('everywhere'))).toBe(false)
    expect(shows(reasonLine('unsaid'))).toBe(true)
    expect(savedKeys(server)).toEqual([])
  })
})

describe('who is signed in', () => {
  const one = (
    provider: string,
    email: string | null,
  ) => ({ email, signIns: [{ id: 'x', provider, email }] })
  const address = ['someone', 'example.com'].join('@')

  it.each([
    ['Google', one('google', address), 'Signed in with Google', address],
    ['Apple', one('apple', address), 'Signed in with Apple', address],
    ['Apple, which hides the address', one('apple', null), 'Signed in with Apple', APPLE_HIDES],
    ['a way with no name to show', one('test', address), SIGNED_IN_AS, address],
    [
      'two ways',
      { ...one('google', address), signIns: [{ provider: 'google' }, { provider: 'apple' }] },
      SIGNED_IN_AS,
      address,
    ],
    ['no way known and no address', { email: null }, SIGNED_IN, null],
  ])('with %s', async (_, extra, label, detail) => {
    await openAccount(extra)
    const { parentElement } = screen.getByText(label)
    expect(parentElement!.textContent).toBe(`${label}${detail ?? ''}`)
    expect(button(SIGN_OUT)).toBeInTheDocument()
  })

  it('counts the devices anew when the section opens', async () => {
    const status = vi.fn(sessionAnswer(ANA, { sessions: 1 }))
    await openAccount({}, status)
    expect(shows(signedInOn(1))).toBe(true)
    expect(status).toHaveBeenCalledTimes(2)
  })

  it('offline, both ways out are off and it says why', async () => {
    await openAccount()
    setOnline(false)
    act(() => void window.dispatchEvent(new Event('offline')))
    await pass()
    expect(shows(OFFLINE_SIGN_OUT[1])).toBe(true)
    expect(isOff(button(SIGN_OUT))).toBe(true)
    expect(isOff(button(SIGN_OUT_EVERYWHERE))).toBe(true)
    fireEvent.click(button(SIGN_OUT))
    expect(sent('/api/auth/sign-out')).toEqual([])
  })

  it('on a saved copy says no count, which is not known', async () => {
    await openAccount()
    server.status = ranOut
    fireEvent.click(screen.getByRole('button', { name: 'Refresh data' }))
    await pass(1000)
    await goToAccount()
    expect(shows(SIGNED_IN)).toBe(true)
    expect(screen.queryByRole('button', { name: SIGN_OUT_EVERYWHERE })).toBeNull()
  })

  it('at the old address stays the link it was', async () => {
    await openAccount({}, accessAnswer(OWNER))
    expect(shows(SIGNED_IN_AS)).toBe(true)
    expect(screen.getByRole('link', { name: SIGN_OUT })).toHaveAttribute('href', expect.stringContaining('/cdn-cgi/'))
    expect(screen.queryByRole('button', { name: SIGN_OUT_EVERYWHERE })).toBeNull()
  })
})
