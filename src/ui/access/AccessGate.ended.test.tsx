/**
 * The two marks of a 401 of the app's own sign-in. A session that ran out keeps what the browser kept, read-only, with
 * the notice; one that was ended on purpose takes all of it away, whichever request hears of it. The refusals with no
 * mark, and the ones that ask the person to confirm it is them, do what they did.
 */
import { act, fireEvent, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ACCESS_ANSWER_MS } from '#src/data/answerLimits.ts'
import { ApiError, req } from '#src/data/apiClient.ts'
import { appSource } from '#src/testing/appSource.ts'
import {
  ANA,
  OWNER,
  accessAnswer,
  canAdd,
  ended,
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
  slow,
  installServer,
  visit,
} from '#src/testing/gateHarness.tsx'
import { SIGN_IN_ENDED } from './signInEnded'

const [ENDED] = SIGN_IN_ENDED.split('\n') as [string]
const notice = () => shows(ENDED)
const SIGN_IN = 'Sign in to Keel'

const server = installServer()
const refresh = () => fireEvent.click(screen.getByRole('button', { name: 'Refresh data' }))

/** What `who` keeps on the device beside the copy: the series they stopped, and the rest of `OWNER_KEYS`. */
function keepSettings(who: string) {
  localStorage.setItem(`expense:stopped-recurring:${who}`, '{}')
  localStorage.setItem(`expense:dismissed-recurring:${who}`, '[]')
  localStorage.setItem(`exp-onboarding-skipped:${who}`, '1')
  localStorage.setItem(`expense:push-device:${who}`, 'device')
  localStorage.setItem(`expenses-capture-setup:${who}`, '{}')
  // An open app with nothing to review has cleared the icon by now: only what comes after counts.
  server.clearAppBadge.mockClear()
}
const settingsKept = () => Object.keys(localStorage).filter((key) => /recurring|onboarding|push-device|setup/.test(key))

/** Ana signs in and the app opens on her ledger, live. */
async function anaOpens() {
  const source = appSource(ledgerOf(ANA))
  openGate(source)
  await pass()
  expect(shows(mark(ANA))).toBe(true)
  return source
}

describe('a session that ran out (401 Keel-Session)', () => {
  it('opens the copy read-only with the notice, and keeps it and the settings', async () => {
    await visit(server, ANA)
    keepSettings(ANA)
    server.status = ranOut
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    expect(shows(mark(ANA))).toBe(true)
    expect(notice()).toBe(true)
    expect(canAdd()).toBe(false)
    expect(savedKeys(server)).toEqual([`ledger:${ANA}`])
    expect(settingsKept()).toHaveLength(5)
  })

  it('with no copy, shows the sign-in screen', async () => {
    server.status = ranOut
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    expect(shows(SIGN_IN)).toBe(true)
  })

  it('found by a refresh, turns the open app into its copy with the notice', async () => {
    await anaOpens()
    server.status = ranOut
    refresh()
    await pass(1000)
    expect(shows(mark(ANA))).toBe(true)
    expect(notice()).toBe(true)
    expect(canAdd()).toBe(false)
    expect(savedKeys(server)).toEqual([`ledger:${ANA}`])
  })

  it('found by the first read of the ledger, is asked about and said the same way', async () => {
    await visit(server, ANA)
    const source = appSource(ledgerOf(ANA))
    source.readReferencePart = async () => {
      server.status = ranOut
      return req('/api/expenses/reference')
    }
    server.other = ranOut
    server.status = sessionAnswer(ANA)
    openGate(source)
    await pass()
    expect(notice()).toBe(true)
    expect(savedKeys(server)).toEqual([`ledger:${ANA}`])
  })

  it('answering a write leaves the app and what was typed where they are', async () => {
    await anaOpens()
    server.other = ranOut
    await expect(req('/api/expenses/transactions', { method: 'POST' })).rejects.toThrow()
    await pass()
    expect(canAdd()).toBe(true)
    expect(savedKeys(server)).toEqual([`ledger:${ANA}`])
  })
})

describe('a session that was ended (401 Keel-Session-Ended)', () => {
  const gone = () => {
    expect(shows(mark(ANA))).toBe(false)
    expect(notice()).toBe(false)
    expect(shows(SIGN_IN)).toBe(true)
    expect(savedKeys(server)).toEqual([])
    expect(settingsKept()).toEqual([])
    expect(server.clearAppBadge).toHaveBeenCalled()
  }

  it('at the start takes the copy, the icon’s number and the per-person settings, and nothing that is the device’s', async () => {
    await visit(server, ANA)
    keepSettings(ANA)
    localStorage.setItem('exp-theme', 'dark')
    server.status = ended
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    gone()
    expect(localStorage.getItem('exp-theme')).toBe('dark')
  })

  it('answering a late start takes the copy that opened meanwhile off the screen too', async () => {
    await visit(server, ANA)
    keepSettings(ANA)
    const asked = slow()
    server.status = asked.ask
    openGate(appSource(ledgerOf(ANA)))
    await pass(ACCESS_ANSWER_MS)
    expect(shows(mark(ANA))).toBe(true)
    asked.answer(ended)
    await pass()
    gone()
  })

  it.each([
    ['a write', { method: 'POST' }],
    ['a read in the background', {}],
  ])('answering %s of the open app does the same at once', async (_, init) => {
    await anaOpens()
    keepSettings(ANA)
    server.status = ended
    server.other = ended
    await expect(req('/api/anything', init)).rejects.toThrow()
    await pass()
    gone()
  })

  it('is not undone by a read of the ledger that was on its way', async () => {
    const source = await anaOpens()
    const read = source.readReferencePart.bind(source)
    let release = () => undefined as void
    const held = new Promise<void>((resolve) => (release = resolve))
    source.readReferencePart = () => held.then(read)
    refresh()
    await pass()
    server.status = ended
    server.other = ended
    await expect(req('/api/anything')).rejects.toThrow()
    await pass()
    release()
    await pass(1000)
    expect(savedKeys(server)).toEqual([])
  })

  it('is heard by a tab that another tab’s drop tells', async () => {
    await anaOpens()
    server.status = ended
    localStorage.setItem('keel:account', '')
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: 'keel:account', newValue: '' })))
    await pass()
    expect(shows(mark(ANA))).toBe(false)
    expect(savedKeys(server)).toEqual([])
  })

  it('leaves the app open to sign in to again, which keeps a copy again', async () => {
    server.status = ended
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    server.status = sessionAnswer(ANA)
    act(() => {
      localStorage.setItem('keel:account', ANA)
      window.dispatchEvent(new StorageEvent('storage', { key: 'keel:account', newValue: ANA }))
    })
    await pass()
    expect(canAdd()).toBe(true)
    expect(savedKeys(server)).toEqual([`ledger:${ANA}`])
  })
})

describe('the other refusals', () => {
  it.each([401, 403])('an unmarked %i drops the copy, as at the old address, and leaves the settings', async (code) => {
    await visit(server, ANA)
    keepSettings(ANA)
    server.status = refused(code)
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    expect(shows(mark(ANA))).toBe(false)
    expect(savedKeys(server)).toEqual([])
    expect(settingsKept()).toHaveLength(5)
  })

  it.each(['proof_required', 'not_first_sign_in'])('a 409 %s does nothing to the copy or the app', async (code) => {
    await anaOpens()
    server.other = () => Promise.resolve(json({ error: 'Confirm it is you', code }, 409))
    await expect(req('/api/account/sign-ins/x', { method: 'DELETE' })).rejects.toBeInstanceOf(ApiError)
    await pass()
    expect(canAdd()).toBe(true)
    expect(savedKeys(server)).toEqual([`ledger:${ANA}`])
  })
})

describe('the mark of an ended session at today’s address, which nothing there sends', () => {
  it('to the status is a 401 as it always was: the copy goes, and the settings stay', async () => {
    await visit(server, OWNER, accessAnswer(OWNER))
    keepSettings(OWNER)
    server.status = ended
    openGate(appSource(ledgerOf(OWNER)))
    await pass()
    expect(savedKeys(server)).toEqual([])
    expect(settingsKept()).toHaveLength(5)
    expect(server.clearAppBadge).not.toHaveBeenCalled()
  })

  it('to any other request does nothing to the open app or what it keeps', async () => {
    server.status = accessAnswer(OWNER)
    openGate(appSource(ledgerOf(OWNER)))
    await pass()
    keepSettings(OWNER)
    server.other = ended
    await expect(req('/api/anything')).rejects.toThrow()
    await pass()
    expect(canAdd()).toBe(true)
    expect(savedKeys(server)).toEqual([`ledger:${OWNER}`])
    expect(settingsKept()).toHaveLength(5)
  })
})
