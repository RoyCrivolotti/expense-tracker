/**
 * Apple's reviewer's way in on the sign-in screen. The breaking cases come first: no link unless the host takes a code,
 * none in the sheet that signs in again, and a refused code that leaves the buttons where they were. Then a code that
 * works, which names the review account before anything asks who is signed in, and loads the page anew.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { accountHere, noteAccountHere } from '#src/data/accountHere.ts'
import { SIGN_IN_ANSWER_MS } from '#src/data/answerLimits.ts'
import { appSource } from '#src/testing/appSource.ts'
import {
  ANA,
  down,
  installServer,
  json,
  ledgerOf,
  loadedAgain,
  openGate,
  pass,
  ranOut,
  refused,
  setOnline,
  shows,
  silent,
} from '#src/testing/gateHarness.tsx'
import {
  REVIEW_CODE_LABEL,
  REVIEW_LINK,
  REVIEW_SIGN_IN,
  SIGN_IN_HEADING,
  codeProblemLine,
  continueWith,
} from './signInWords'
import { SignInPanel } from './SignInPanel'

const server = installServer()
const REVIEWER = 'u42'
// Made at run time: a secret scanner reads a literal token-shaped string as a live secret.
const CODE = ['made', 'up', 'review', 'code', 'for', 'tests'].join('-')

const takesCode = () => Promise.resolve(json({ providers: ['google', 'apple'], review: true, test: false }))
const sent = () =>
  (vi.mocked(fetch).mock.calls as [string, RequestInit?][])
    .filter(([url]) => url === '/api/auth/review')
    .map(([, init]) => JSON.parse(init?.body as string) as Record<string, unknown>)

async function signedOutScreen() {
  server.status = ranOut
  openGate(appSource(ledgerOf(ANA)))
  await pass()
  expect(shows(SIGN_IN_HEADING)).toBe(true)
}

/** The screen with the code's field open, and `code` typed in it. */
async function typed(code = CODE) {
  server.auth.ways = takesCode
  await signedOutScreen()
  fireEvent.click(screen.getByRole('button', { name: REVIEW_LINK }))
  fireEvent.change(screen.getByLabelText(REVIEW_CODE_LABEL), { target: { value: code } })
}

const send = async (ms = 0) => {
  fireEvent.click(screen.getByRole('button', { name: REVIEW_SIGN_IN }))
  await pass(ms)
}

const buttonsAt = () =>
  ['apple', 'google'].map((provider) =>
    screen.getByRole('button', { name: continueWith(provider as 'apple' | 'google') }),
  )

describe('breaking cases: where there is no way in with a code', () => {
  it('a host that does not take one, or cannot be asked, shows no link', async () => {
    for (const ways of [
      () => Promise.resolve(json({ providers: ['google', 'apple'], review: false, test: false })),
      () => Promise.resolve(json({ providers: ['google', 'apple'] })),
      () => Promise.resolve(json({ providers: ['google', 'apple'], review: 'yes' })),
      down,
    ]) {
      server.auth.ways = ways
      await signedOutScreen()
      expect(screen.queryByRole('button', { name: REVIEW_LINK })).toBeNull()
      document.body.innerHTML = ''
    }
  })

  it('the sheet that signs in again over a saved copy has none, even while the host takes a code', async () => {
    server.auth.ways = takesCode
    render(<SignInPanel problem={null} />)
    await pass()
    expect(screen.getByRole('button', { name: continueWith('apple') })).toBeTruthy()
    expect(screen.queryByRole('button', { name: REVIEW_LINK })).toBeNull()
  })

  it('the field sends nothing while it is empty or holds only spaces', async () => {
    await typed('   ')
    await send()
    expect(sent()).toEqual([])
    expect(screen.getByRole('button', { name: REVIEW_SIGN_IN }).getAttribute('aria-disabled')).toBe('true')
  })

  it('offline the field sends nothing', async () => {
    await typed()
    setOnline(false)
    window.dispatchEvent(new Event('offline'))
    await pass()
    await send()
    expect(sent()).toEqual([])
  })
})

describe('breaking cases: a code that is not taken', () => {
  const REFUSALS: [string, () => Promise<Response>, Parameters<typeof codeProblemLine>[0]][] = [
    ['wrong', refused(401), { line: 'wrong-code' }],
    ['no longer taken', refused(404), { line: 'closed' }],
    ['tried too often', refused(429), { line: 'too-many' }],
    ['met by a server error', refused(500), { line: 'keel-error' }],
    ['not answered', down, { line: 'unfinished' }],
  ]
  it.each(REFUSALS)('%s: says so under the field, and moves no button', async (_, answer, problem) => {
    await typed()
    const before = buttonsAt()
    server.auth.review = answer
    await send()
    expect(shows(codeProblemLine(problem))).toBe(true)
    expect(buttonsAt()).toEqual(before)
    expect(loadedAgain()).toBe(0)
    expect(screen.getByLabelText<HTMLInputElement>(REVIEW_CODE_LABEL).value).toBe(CODE)
  })

  it('an answer that never comes is given up on in time, and the account here is then unknown', async () => {
    noteAccountHere(ANA)
    await typed()
    server.auth.review = silent
    await send(SIGN_IN_ANSWER_MS + 100)
    expect(shows(codeProblemLine({ line: 'unfinished' }))).toBe(true)
    expect(accountHere()).toBe('')
  })
})

describe('a code that works', () => {
  it('sends the code as typed, without the spaces round it, and the surface', async () => {
    await typed(`  ${CODE} `)
    server.auth.review = () => Promise.resolve(json({ ok: true, account: REVIEWER, isNew: false }))
    await send()
    expect(sent()).toHaveLength(1)
    expect(sent()[0]?.code).toBe(CODE)
    expect(['web', 'computer']).toContain(sent()[0]?.surface)
  })

  it('names the review account here, then loads the page anew', async () => {
    noteAccountHere(ANA)
    await typed()
    server.auth.review = () => Promise.resolve(json({ ok: true, account: REVIEWER, isNew: false }))
    await send()
    expect(accountHere()).toBe(REVIEWER)
    expect(loadedAgain()).toBe(1)
  })
})
