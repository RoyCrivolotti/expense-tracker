/**
 * The sign-in screen of a host of the app's own sign-in, and a sign-in coming back to the app. The breaking cases come
 * first: two people one after the other in one browser while the server is slow or silent, a return that is not this
 * page's, and the old address, which must not change. Hand-overs are made by the test, at random.
 */
import { act, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accountHere, noteAccountHere } from '#src/data/accountHere.ts'
import { ACCESS_ANSWER_MS, SIGN_IN_ANSWER_MS } from '#src/data/answerLimits.ts'
import { HELLO_MS } from '#src/native/keelChannel.ts'
import { appSource } from '#src/testing/appSource.ts'
import {
  ANA,
  BEN,
  OWNER,
  accessAnswer,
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
  sessionAnswer,
  setOnline,
  shows,
  silent,
  slow,
  visit,
} from '#src/testing/gateHarness.tsx'
import logo from '../components/Logo.module.css'
import banner from '../components/OfflineBanner.module.css'
import { setMotionDisabledForTests } from '../hooks/motion'
import { resetOpeningAnimationForTests } from '../hooks/openingAnimation'
import { installInstantDigest } from '#src/testing/instantDigest.ts'
import { CHANGED_HANDS } from './changedHands'
import styles from './SignInScreen.module.css'
import { SIGNING_IN, arrivalShown, takeSignInArrival } from './signInArrival'
import { makeVerifier, startSignIn } from './signInFlow'
import {
  FIRST_TIME,
  NO_WAYS,
  OFFLINE,
  OFFLINE_SENTENCES,
  SIGN_IN_HEADING,
  lastTime,
  opening,
  problemLine,
  reasonLine,
  type SignInProblem,
} from './signInWords'

const server = installServer()
installInstantDigest()

const endedFor = (code?: string) => () =>
  Promise.resolve(
    json({ error: 'Signed out', ...(code ? { code } : {}) }, 401, { 'WWW-Authenticate': 'Keel-Session-Ended' }),
  )

const LOGO = 'Replay the logo animation'
/** The buttons that do something: every one but the mark. */
const choices = () => screen.queryAllByRole('button').filter((each) => each.getAttribute('aria-label') !== LOGO)
const buttons = () => choices().map((button) => button.textContent)
const button = (name: string) => screen.getByRole('button', { name })
/** Off and still holding the keyboard's place, which a `disabled` button would lose. */
const isOff = (each: HTMLElement) => each.getAttribute('aria-disabled') === 'true' && !each.hasAttribute('disabled')
const allOff = () => choices().every(isOff)
/** What a screen reader is told as it changes. */
const spoken = () => screen.getAllByRole('status').map((region) => region.textContent)
const asked = (path: string) =>
  (vi.mocked(fetch).mock.calls as [string, RequestInit?][]).filter(([url]) => url === path).length

/** A browser that has never been signed in, at a host of the app's own sign-in, with no session. */
async function signedOutScreen() {
  server.status = ranOut
  const view = openGate(appSource(ledgerOf(ANA)))
  await pass()
  expect(shows(SIGN_IN_HEADING)).toBe(true)
  return view
}

/**
 * This tab presses Google's button, and the provider sends the person back to `fragment` with this page loaded anew,
 * as a browser does. `fragment` gets a fresh hand-over when it is just `signed-in`.
 */
async function backFromProvider(fragment = 'signed-in') {
  const go = vi.fn()
  void startSignIn('google', undefined, go)
  await pass()
  expect(go).toHaveBeenCalled()
  const hash = fragment === 'signed-in' ? `#signed-in=${makeVerifier()}` : `#${fragment}`
  takeSignInArrival({ hash, origin: window.location.origin, pathname: '/', search: '' }, window.history)
}

describe('two people, one after the other, in one browser', () => {
  it.each([
    ['slow', silent],
    ['lost', down],
  ])('when the answer to who is signed in is %s, the one before is never shown to the next', async (_, answer) => {
    await visit(server, ANA)
    server.auth.redeem = () => Promise.resolve(json({ ok: true, account: BEN }))
    await backFromProvider()
    server.status = answer
    openGate(appSource(ledgerOf(ANA)))
    await pass(ACCESS_ANSWER_MS + 5000)
    expect(shows(mark(ANA))).toBe(false)
    expect(accountHere()).toBe(BEN)
  })

  it('also when the server does not name the account it signed in', async () => {
    await visit(server, ANA)
    server.auth.redeem = () => Promise.resolve(json({ ok: true }))
    await backFromProvider()
    server.status = silent
    openGate(appSource(ledgerOf(ANA)))
    await pass(ACCESS_ANSWER_MS + 5000)
    expect(shows(mark(ANA))).toBe(false)
    expect(accountHere()).toBe('')
  })

  it('names the new account before anything asks who is signed in, and asks only after the redeem', async () => {
    noteAccountHere(ANA)
    ;(await signedOutScreen()).unmount()
    const redeem = slow()
    server.auth.redeem = redeem.ask
    await backFromProvider()
    const notedWhenAsked: (string | null)[] = []
    server.status = () => {
      notedWhenAsked.push(accountHere())
      return sessionAnswer(BEN)()
    }
    openGate(appSource(ledgerOf(BEN)))
    await pass(SIGN_IN_ANSWER_MS / 2)
    expect(shows(SIGNING_IN)).toBe(true)
    expect(notedWhenAsked).toEqual([])
    redeem.answer(() => Promise.resolve(json({ ok: true, account: BEN })))
    await pass()
    expect(notedWhenAsked[0]).toBe(BEN)
    expect(shows(mark(BEN))).toBe(true)
  })

  it('the page left open for the first person loads again, and says why once it has', async () => {
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    server.status = sessionAnswer(BEN)
    act(() => {
      localStorage.setItem('keel:account', BEN)
      window.dispatchEvent(new StorageEvent('storage', { key: 'keel:account', newValue: BEN }))
    })
    await pass()
    expect(loadedAgain()).toBe(1)
    await pass()
    expect(shows(CHANGED_HANDS)).toBe(true)
  })
})

describe('a return this page did not start', () => {
  it('is ignored: nothing is sent, and the screen shows no error', async () => {
    const { origin } = window.location
    takeSignInArrival({ hash: `#signed-in=${makeVerifier()}`, origin, pathname: '/', search: '' }, window.history)
    await signedOutScreen()
    expect(asked('/api/auth/redeem')).toBe(0)
    expect(shows(problemLine({ line: 'failed' }))).toBe(false)
    arrivalShown()
  })
})

describe('the old address', () => {
  it('still says a session that Access ended may have expired, and shows no sign-in screen', async () => {
    server.status = () =>
      Promise.resolve({ type: 'opaqueredirect', ok: false, status: 0, headers: new Headers() } as Response)
    openGate(appSource(ledgerOf(OWNER)))
    await pass()
    expect(shows('Your session may have expired. Sign in again to continue.')).toBe(true)
    expect(shows(SIGN_IN_HEADING)).toBe(false)
    expect(asked('/api/auth/ways')).toBe(0)
  })

  it('still says it cannot reach the server', async () => {
    server.status = down
    openGate(appSource(ledgerOf(OWNER)))
    await pass(ACCESS_ANSWER_MS)
    expect(shows('Can’t reach the server')).toBe(true)
  })

  it('opens as before', async () => {
    await visit(server, OWNER, accessAnswer(OWNER))
    expect(asked('/api/auth/ways')).toBe(0)
  })
})

describe('the sign-in screen', () => {
  it('has Apple first, then Google, and the line for a browser never signed in', async () => {
    await signedOutScreen()
    expect(buttons()).toEqual(['Continue with Apple', 'Continue with Google'])
    expect(shows(FIRST_TIME)).toBe(true)
    expect(spoken()).toEqual(['', ''])
  })

  it('draws only the ways the host offers', async () => {
    server.auth.ways = () => Promise.resolve(json({ providers: ['google'], review: false, test: false }))
    await signedOutScreen()
    expect(buttons()).toEqual(['Continue with Google'])
  })

  it('with no way offered, says so, and asks again when told', async () => {
    server.auth.ways = () => Promise.resolve(json({ providers: [], review: false, test: false }))
    await signedOutScreen()
    expect(shows(NO_WAYS)).toBe(true)
    expect(buttons()).toEqual(['Try again'])
    server.auth.ways = () => Promise.resolve(json({ providers: ['apple', 'google'], review: false, test: false }))
    fireEvent.click(button('Try again'))
    await pass()
    expect(asked('/api/auth/ways')).toBe(2)
    expect(buttons()).toEqual(['Continue with Apple', 'Continue with Google'])
  })

  it('draws both ways when the host cannot be asked', async () => {
    server.auth.ways = down
    await signedOutScreen()
    expect(buttons()).toEqual(['Continue with Apple', 'Continue with Google'])
  })

  it('offline, says so and turns both buttons off', async () => {
    setOnline(false)
    await signedOutScreen()
    expect(spoken()).toEqual([OFFLINE, ''])
    expect(allOff()).toBe(true)
  })

  it('says it is offline in the box of the app’s own banner, aloud once, and takes the box away after', async () => {
    await signedOutScreen()
    const [region] = screen.getAllByRole('status')
    act(() => {
      setOnline(false)
      window.dispatchEvent(new Event('offline'))
    })
    const box = screen.getByText(OFFLINE_SENTENCES[0]).closest(`.${banner.banner}`)
    expect(box).not.toBeNull()
    expect(box!.querySelector('svg')).not.toBeNull()
    // In the region that was there before it, and in no second one, which would say it again.
    expect(region).toContainElement(box as HTMLElement)
    expect(box!.closest('[role="status"]')).toBe(region)
    expect(spoken()).toEqual([OFFLINE, ''])
    act(() => {
      setOnline(true)
      window.dispatchEvent(new Event('online'))
    })
    await pass()
    expect(region).toBeEmptyDOMElement()
  })

  it('says every other line in the same box, aloud, and without the icon of no network', async () => {
    ;(await signedOutScreen()).unmount()
    await backFromProvider('sign-in-error=cancelled')
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    const line = problemLine({ line: 'cancelled' })
    const box = screen.getByText(line).closest(`.${banner.banner}`)
    expect(box).not.toBeNull()
    expect(box!.querySelector('svg')).toBeNull()
    expect(spoken()).toEqual([line, ''])
  })

  it('keeps room for every line that can come, where no reader or search finds it, so the buttons hold still', async () => {
    await signedOutScreen()
    const [region] = screen.getAllByRole('status')
    const kept = () => [...document.querySelectorAll('[data-unsaid]')].map((each) => each.getAttribute('data-unsaid'))
    const came: string[] = []
    const answers: [() => Promise<Response>, SignInProblem][] = [
      [refused(429), { line: 'too-many' }],
      [refused(500), { line: 'keel-error' }],
      [refused(503), { line: 'provider-down', provider: 'google' }],
      [down, { line: 'unreachable' }],
    ]
    for (const [answer, problem] of answers) {
      server.auth.start = answer
      fireEvent.click(button('Continue with Google'))
      await pass()
      expect(region).toHaveTextContent(problemLine(problem))
      came.push(problemLine(problem))
    }
    expect(kept()).toEqual(expect.arrayContaining([...came, ...OFFLINE_SENTENCES, NO_WAYS, reasonLine('everywhere')]))
    expect(document.body.textContent).not.toContain(NO_WAYS)
    for (const each of document.querySelectorAll('[data-unsaid]')) expect(each.closest('[aria-hidden]')).not.toBeNull()
  })

  it('keeps room for all that the line under the buttons can say, pressed, at rest and where there are no buttons', async () => {
    server.auth.ways = () => Promise.resolve(json({ providers: [] }))
    server.auth.start = silent
    await signedOutScreen()
    const kept = () =>
      [...screen.getByRole('main').lastElementChild!.querySelectorAll('[data-unsaid]')].map((each) =>
        each.getAttribute('data-unsaid'),
      )
    const all = [FIRST_TIME, opening('apple'), opening('google')]
    expect(kept()).toEqual(all)
    expect(screen.getByRole('main').lastElementChild).toHaveClass(styles.unseen!)
    server.auth.ways = () => Promise.resolve(json({ providers: ['apple', 'google'] }))
    fireEvent.click(button('Try again'))
    await pass()
    expect(screen.getByRole('main').lastElementChild).not.toHaveClass(styles.unseen!)
    fireEvent.click(button('Continue with Google'))
    await pass()
    expect(shows(opening('google'))).toBe(true)
    expect(kept()).toEqual(all)
  })

  it('keeps room for the longest lines only when it opened with one, and then also once it has gone', async () => {
    const longest = problemLine({ line: 'different-account' })
    const kept = () => document.querySelector(`[data-unsaid="${longest}"]`)
    const first = await signedOutScreen()
    expect(kept()).toBeNull()
    first.unmount()
    await backFromProvider('sign-in-error=different-account')
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    expect(shows(longest)).toBe(true)
    server.auth.start = silent
    fireEvent.click(button('Continue with Google'))
    await pass()
    expect(shows(longest)).toBe(false)
    expect(kept()).not.toBeNull()
  })

  it('shows which button to choose while it waits to hear of the ways, so nothing moves when they come', async () => {
    server.auth.ways = silent
    await signedOutScreen()
    expect(shows(FIRST_TIME)).toBe(true)
  })

  it('keeps the font it opens in: one that comes later would move the buttons', async () => {
    const file = { family: 'Theirs', status: 'loading' }
    const fonts = Object.assign(new Set([file]), { load: () => Promise.resolve([]) })
    document.body.style.fontFamily = 'Theirs, serif'
    server.auth.start = silent
    Object.defineProperty(document, 'fonts', { configurable: true, value: fonts })
    try {
      const late = await signedOutScreen()
      expect(screen.getByRole('main')).toHaveClass(styles.deviceFont!)
      file.status = 'loaded'
      fireEvent.click(button('Continue with Google'))
      await pass()
      expect(screen.getByRole('main')).toHaveClass(styles.deviceFont!)
      late.unmount()
      await signedOutScreen()
      expect(screen.getByRole('main')).not.toHaveClass(styles.deviceFont!)
    } finally {
      Reflect.deleteProperty(document, 'fonts')
      document.body.style.fontFamily = ''
    }
  })

  describe('the mark', () => {
    beforeEach(() => {
      setMotionDisabledForTests(false)
      resetOpeningAnimationForTests()
    })
    afterEach(() => setMotionDisabledForTests(true))
    /** The sign-in screen's own mark, and not the one of the opening screen. */
    const drawn = () => button(LOGO)
    const moving = () => drawn().querySelector('g')!.getAttribute('class') ?? ''
    const comesToRest = () => {
      const egg = drawn().querySelector('g > path')!
      // React listens under one of these two names, depending on what the environment's styles support.
      for (const type of ['animationend', 'webkitAnimationEnd'])
        fireEvent(egg, Object.assign(new Event(type, { bubbles: true }), { animationName: logo.grow }))
    }

    it('plays once as the app opens, and again on a press, which goes nowhere and starts nothing', async () => {
      await signedOutScreen()
      expect(moving()).toBe(logo.swing)
      comesToRest()
      expect(moving()).toBe('')

      const at = window.location.href
      const before = vi.mocked(fetch).mock.calls.length
      fireEvent.click(drawn())
      expect(moving()).toBe(logo.replaySwing)
      comesToRest()
      await pass()
      expect(moving()).toBe('')
      expect(vi.mocked(fetch).mock.calls.length).toBe(before)
      expect(window.location.href).toBe(at)
      expect(loadedAgain()).toBe(0)
      expect(choices().some(isOff)).toBe(false)
    })

    it('stays still for whoever asked for less motion, pressed or not', async () => {
      setMotionDisabledForTests(true)
      await signedOutScreen()
      expect(moving()).toBe('')
      fireEvent.click(drawn())
      expect(moving()).toBe('')
    })
  })

  it('pressed, says the provider is opening and takes no second press', async () => {
    const start = slow()
    server.auth.start = start.ask
    await signedOutScreen()
    fireEvent.click(button('Continue with Google'))
    await pass()
    expect(shows(opening('google'))).toBe(true)
    expect(allOff()).toBe(true)
    fireEvent.click(button('Continue with Apple'))
    start.answer(refused(503))
    await pass()
    expect(asked('/api/auth/start')).toBe(1)
    expect(shows(problemLine({ line: 'provider-down', provider: 'google' }))).toBe(true)
    expect(isOff(button('Continue with Google'))).toBe(false)
  })

  it.each<[string, () => Promise<unknown>]>([
    ['another version', () => Promise.resolve({ ok: true, version: 2 })],
    ['nothing in time', () => new Promise(() => undefined)],
  ])('in an iPhone app that answers with %s, says so and lets both buttons go', async (_, postMessage) => {
    vi.stubGlobal('webkit', { messageHandlers: { keel: { postMessage } } })
    await signedOutScreen()
    fireEvent.click(button('Continue with Google'))
    await pass(HELLO_MS + 100)
    expect(shows(problemLine({ line: 'failed' }))).toBe(true)
    expect(shows(opening('google'))).toBe(false)
    expect(choices().some(isOff)).toBe(false)
    expect(asked('/api/auth/start')).toBe(0)
  })

  it('pressed with the keyboard, keeps its place and says aloud what happens', async () => {
    const start = slow()
    server.auth.start = start.ask
    await signedOutScreen()
    button('Continue with Google').focus()
    fireEvent.click(button('Continue with Google'))
    await pass()
    expect(button('Continue with Google')).toHaveFocus()
    expect(spoken()).toEqual(['', opening('google')])
    start.answer(refused(500))
    await pass()
    expect(button('Continue with Google')).toHaveFocus()
    expect(spoken()).toEqual([problemLine({ line: 'keel-error' }), ''])
  })

  it('puts whoever pressed Try again on the first way, once there is one', async () => {
    server.auth.ways = () => Promise.resolve(json({ providers: [] }))
    await signedOutScreen()
    button('Try again').focus()
    fireEvent.click(button('Try again'))
    await pass()
    expect(button('Try again')).toHaveFocus()
    server.auth.ways = () => Promise.resolve(json({ providers: ['google'] }))
    fireEvent.click(button('Try again'))
    expect(isOff(button('Try again'))).toBe(true)
    await pass()
    expect(button('Continue with Google')).toHaveFocus()
  })

  it.each([
    ['says nothing', silent],
    ['says something that is no answer', () => Promise.resolve(json(null))],
  ])('when the host %s of its ways, has a way on', async (_, ways) => {
    server.auth.ways = ways
    server.auth.start = silent
    await signedOutScreen()
    await pass(ACCESS_ANSWER_MS)
    const [first] = choices()
    fireEvent.click(first!)
    await pass()
    expect(asked('/api/auth/start') + asked('/api/auth/ways')).toBe(2)
  })

  it('when a start gets no answer, says so and can be pressed again', async () => {
    server.auth.start = silent
    await signedOutScreen()
    fireEvent.click(button('Continue with Google'))
    await pass(SIGN_IN_ANSWER_MS)
    expect(spoken()).toEqual([problemLine({ line: 'unreachable' }), ''])
    expect(choices().some(isOff)).toBe(false)
  })

  it('brought back from the browser’s cache, lets the pressed button go', async () => {
    server.auth.start = silent
    await signedOutScreen()
    fireEvent.click(button('Continue with Apple'))
    await pass()
    expect(isOff(button('Continue with Apple'))).toBe(true)
    act(() => void window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })))
    expect(isOff(button('Continue with Apple'))).toBe(false)
    expect(shows(FIRST_TIME)).toBe(true)
  })
})

describe('why the person is there', () => {
  it.each([
    ['signed-out', 'signed-out'],
    ['everywhere', 'everywhere'],
    ['removed', 'removed'],
    ['connected', 'connected'],
    [undefined, 'unsaid'],
    ['a word this page does not know', 'unsaid'],
  ] as const)('a session ended with %s says its line', async (code, reason) => {
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    server.status = endedFor(code)
    fireEvent.click(button('Refresh data'))
    await pass(1000)
    expect(shows(SIGN_IN_HEADING)).toBe(true)
    expect(shows(reasonLine(reason))).toBe(true)
  })

  it('a browser that lost its note of who was signed in gets the screen and its line too', async () => {
    server.status = endedFor('everywhere')
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    expect(accountHere()).toBeNull()
    expect(shows(SIGN_IN_HEADING)).toBe(true)
    expect(shows(reasonLine('everywhere'))).toBe(true)
    expect(buttons()).toEqual(['Continue with Apple', 'Continue with Google'])
  })

  it('says its line also when the word comes long after the refusal', async () => {
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    let finish = () => undefined as void
    const body = new ReadableStream({
      start(controller) {
        finish = () => {
          controller.enqueue(new TextEncoder().encode(JSON.stringify({ code: 'everywhere' })))
          controller.close()
        }
      },
    })
    const headers = { 'WWW-Authenticate': 'Keel-Session-Ended' }
    server.status = () => Promise.resolve(new Response(body, { status: 401, headers }))
    fireEvent.click(button('Refresh data'))
    await pass(1000)
    expect(shows(SIGN_IN_HEADING)).toBe(true)
    expect(shows(reasonLine('everywhere'))).toBe(false)
    finish()
    await pass()
    expect(shows(reasonLine('everywhere'))).toBe(true)
  })

  it('is not hidden by a problem from before someone was signed in', async () => {
    ;(await signedOutScreen()).unmount()
    await backFromProvider('sign-in-error=cancelled')
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    expect(shows(problemLine({ line: 'cancelled' }))).toBe(true)
    // Another tab signs Ana in, this one follows, and later the session is ended everywhere.
    server.status = sessionAnswer(ANA)
    act(() => {
      localStorage.setItem('keel:account', ANA)
      window.dispatchEvent(new StorageEvent('storage', { key: 'keel:account', newValue: ANA }))
    })
    await pass()
    expect(shows(mark(ANA))).toBe(true)
    server.status = endedFor('everywhere')
    fireEvent.click(button('Refresh data'))
    await pass(1000)
    expect(shows(reasonLine('everywhere'))).toBe(true)
    expect(shows(problemLine({ line: 'cancelled' }))).toBe(false)
  })

  it('a session that ran out, with no copy to show, says it has ended', async () => {
    noteAccountHere(ANA)
    await signedOutScreen()
    expect(shows(reasonLine('ran-out'))).toBe(true)
  })

  it('a tab that closes with another tab says the same line', async () => {
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    server.status = silent
    act(() => {
      localStorage.setItem('keel:account', '')
      window.dispatchEvent(new StorageEvent('storage', { key: 'keel:account', newValue: '' }))
    })
    await pass()
    expect(shows(SIGN_IN_HEADING)).toBe(true)
    act(() => {
      localStorage.setItem('keel:ended-why', 'everywhere')
      window.dispatchEvent(new StorageEvent('storage', { key: 'keel:ended-why', newValue: 'everywhere' }))
    })
    expect(shows(reasonLine('everywhere'))).toBe(true)
  })

  it('goes once someone is signed in', async () => {
    localStorage.setItem('keel:ended-why', 'everywhere')
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    expect(localStorage.getItem('keel:ended-why')).toBeNull()
  })
})

describe('coming back from the provider', () => {
  it.each<[string, SignInProblem]>([
    ['sign-in-error=cancelled', { line: 'cancelled' }],
    ['sign-in-error=failed', { line: 'failed' }],
    ['sign-in-error=unavailable', { line: 'provider-down', provider: 'google' }],
    ['sign-in-error=different-account', { line: 'different-account' }],
    ['sign-in-error=needs-help', { line: 'needs-help' }],
    ['sign-in-error=not-first', { line: 'failed' }],
  ])('with %s, says its line on the screen', async (fragment, problem) => {
    ;(await signedOutScreen()).unmount()
    await backFromProvider(fragment)
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    expect(shows(problemLine(problem))).toBe(true)
    expect(asked('/api/auth/redeem')).toBe(0)
  })

  it.each<[string, () => Promise<Response>, SignInProblem]>([
    ['no answer', down, { line: 'unfinished' }],
    ['a refusal', refused(401), { line: 'failed' }],
    ['an error', refused(500), { line: 'keel-error' }],
  ])('when the redeem meets %s, says so on the screen', async (_, answer, problem) => {
    ;(await signedOutScreen()).unmount()
    server.auth.redeem = answer
    await backFromProvider()
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    expect(shows(problemLine(problem))).toBe(true)
  })

  it('with a redeem that is never answered, ends the wait and says it did not finish', async () => {
    ;(await signedOutScreen()).unmount()
    server.auth.redeem = silent
    await backFromProvider()
    openGate(appSource(ledgerOf(ANA)))
    await pass(SIGN_IN_ANSWER_MS - 1000)
    expect(shows(SIGNING_IN)).toBe(true)
    await pass(1000)
    expect(shows(problemLine({ line: 'unfinished' }))).toBe(true)
    expect(buttons()).toEqual(['Continue with Apple', 'Continue with Google'])
  })

  it('opens the app, and the next time the screen names the way that worked', async () => {
    ;(await signedOutScreen()).unmount()
    server.auth.redeem = () => Promise.resolve(json({ ok: true, account: ANA }))
    await backFromProvider()
    server.status = sessionAnswer(ANA)
    const view = openGate(appSource(ledgerOf(ANA)))
    await pass()
    expect(shows(mark(ANA))).toBe(true)
    view.unmount()

    server.status = endedFor('signed-out')
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    expect(shows(reasonLine('signed-out'))).toBe(true)
    expect(shows(lastTime('google'))).toBe(true)
    expect(shows(FIRST_TIME)).toBe(false)
  })
})
