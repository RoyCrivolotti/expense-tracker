/**
 * Answers that come after the browser's session has become someone else's, on a host of the app's own sign-in. Every tab
 * shares the session, so a tab can have asked as Ana and be answered once Ben has signed in from another. What is said
 * of Ana then must not put her back over him, nor take away what is his.
 */
import { act, fireEvent, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { req } from '#src/data/apiClient.ts'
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
  ledgerOf,
  loadedAgain,
  mark,
  openGate,
  pass,
  ranOut,
  refused,
  savedKeys,
  sessionAnswer,
  shows,
  slow,
  visit,
} from '#src/testing/gateHarness.tsx'

const server = installServer()
const EXPIRED = 'Your session may have expired. Sign in again to continue.'
const DISMISSED = `expense:dismissed-recurring:${BEN}`
const refresh = () => fireEvent.click(screen.getByRole('button', { name: 'Refresh data' }))
const note = () => localStorage.getItem('keel:account')

/** Another tab has written down who is signed in now, and this one is told, unless it sleeps. */
function written(
  account: string,
  { told = true } = {},
) {
  localStorage.setItem('keel:account', account)
  if (told)
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: 'keel:account', newValue: account })))
}

/** Ana's app has asked who is signed in and waits. Then Ben signs in from another tab, whose ledger the server serves. */
async function anaWithALateAnswer(options?: { told: boolean }) {
  const source = appSource(ledgerOf(ANA))
  openGate(source)
  await pass()
  expect(shows(mark(ANA))).toBe(true)
  const asked = slow()
  server.status = asked.ask
  refresh()
  await pass()
  server.status = sessionAnswer(BEN)
  Object.assign(source, appSource(ledgerOf(BEN)))
  written(BEN, options)
  localStorage.setItem(DISMISSED, '["x"]')
  await pass()
  return asked
}

/** The tab is Ben's: his rows, his copy and nothing of his kept as Ana's. */
function bens() {
  expect({
    note: note(),
    keys: savedKeys(server),
    ana: shows(mark(ANA)),
    ben: shows(mark(BEN)),
    settings: localStorage.getItem(DISMISSED),
  }).toEqual({ note: BEN, keys: [`ledger:${BEN}`], ana: false, ben: true, settings: '["x"]' })
  expect(canAdd()).toBe(true)
}

describe('an answer about Ana that comes after Ben has signed in from another tab', () => {
  it.each([
    ['that it is her', sessionAnswer(ANA)],
    ['that her session was ended', ended],
    ['that her session ran out', ranOut],
    ['a refusal', refused(403)],
    ['that the server fails', refused(503)],
    ['nothing, the network having failed', down],
  ])('is not believed when it says %s', async (_, late) => {
    const asked = await anaWithALateAnswer()
    asked.answer(late)
    await pass(1000)
    bens()
  })

  it.each([
    ['that it is her', sessionAnswer(ANA)],
    ['that her session was ended', ended],
    ['that her session ran out', ranOut],
    ['a refusal', refused(403)],
    ['nothing, the network having failed', down],
  ])('is asked for again in a tab that was told nothing, when it says %s', async (_, late) => {
    const asked = await anaWithALateAnswer({ told: false })
    expect(shows(mark(ANA))).toBe(true)
    asked.answer(late)
    await pass(1000)
    bens()
  })

  it('is passed over while the question asked since is still out, which is not asked a third time', async () => {
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    const [first, second] = [slow(), slow()]
    server.status = first.ask
    refresh()
    await pass()
    const asked = vi.fn(second.ask)
    server.status = asked
    written(BEN)
    await pass()
    first.answer(sessionAnswer(ANA))
    await pass()
    expect(note()).toBe(BEN)
    expect(asked).toHaveBeenCalledTimes(1)
    second.answer(sessionAnswer(BEN))
    await pass()
    expect(loadedAgain()).toBe(1)
  })

  it('to any other request, that her session was ended, takes nothing of his', async () => {
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    const asked = slow()
    server.other = asked.ask
    const late = req('/api/recommendations').catch(() => 'failed')
    server.status = sessionAnswer(BEN)
    written(BEN, { told: false })
    localStorage.setItem(DISMISSED, '["x"]')
    asked.answer(ended)
    await pass()
    expect(await late).toBe('failed')
    expect(note()).toBe(BEN)
    expect(localStorage.getItem(DISMISSED)).toBe('["x"]')
  })

  it('is believed when the one there now is who it names, with no second question', async () => {
    const first = slow()
    const asked = vi.fn(first.ask)
    server.status = asked
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    // Another tab that opened at the same moment heard first.
    written(ANA)
    first.answer(sessionAnswer(ANA))
    await pass()
    expect(canAdd()).toBe(true)
    expect(asked).toHaveBeenCalledTimes(1)
  })
})

describe('a page that hears of another account than the one it opened for', () => {
  it('loads again, so nothing it still had to send or say goes on under the other person', async () => {
    await anaWithALateAnswer()
    expect(loadedAgain()).toBe(1)
    bens()
  })

  it('loads again too when Ben signs in after Ana’s session was ended in it', async () => {
    const source = appSource(ledgerOf(ANA))
    openGate(source)
    await pass()
    server.status = ended
    refresh()
    await pass(1000)
    expect(shows(EXPIRED)).toBe(true)
    server.status = sessionAnswer(BEN)
    Object.assign(source, appSource(ledgerOf(BEN)))
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await pass()
    expect(loadedAgain()).toBe(1)
    expect(shows(mark(BEN))).toBe(true)
  })

  it('does not for the same account', async () => {
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    refresh()
    await pass(1000)
    expect(loadedAgain()).toBe(0)
  })

  it('does not at today’s address, where the app changes in place', async () => {
    await visit(server, OWNER, accessAnswer(OWNER))
    const asked = slow()
    server.status = asked.ask
    openGate(appSource(ledgerOf('other@example.com')))
    await pass(4000)
    expect(shows(mark(OWNER))).toBe(true)
    asked.answer(accessAnswer('other@example.com'))
    await pass()
    expect(shows(mark('other@example.com'))).toBe(true)
    expect(loadedAgain()).toBe(0)
  })
})

describe('a session ended in another tab', () => {
  it.each([
    ['the server fails', refused(503)],
    ['there is no network', down],
    ['the server says nothing', slow().ask],
  ])('closes the app at once, also when %s', async (_, then) => {
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    server.status = then
    written('')
    expect(shows(mark(ANA))).toBe(false)
    await pass(5000)
    expect(shows(mark(ANA))).toBe(false)
    expect(shows(EXPIRED)).toBe(true)
  })

  it('opens for whoever the server names next', async () => {
    const source = appSource(ledgerOf(ANA))
    openGate(source)
    await pass()
    server.status = sessionAnswer(BEN)
    Object.assign(source, appSource(ledgerOf(BEN)))
    written('')
    await pass()
    expect(shows(mark(BEN))).toBe(true)
    expect(canAdd()).toBe(true)
  })
})
