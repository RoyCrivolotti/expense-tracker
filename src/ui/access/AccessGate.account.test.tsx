/**
 * The gate on a host of the app's own sign-in: what the browser keeps is kept under `account`, never under the address
 * shown, and is shown to no other account, also where two people use one browser and where a tab is left open while
 * another signs someone else in. The same gate at the old address is in the files beside this one.
 */
import { act, fireEvent, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ACCESS_ANSWER_MS } from '#src/data/answerLimits.ts'
import { appSource } from '#src/testing/appSource.ts'
import {
  ANA,
  BEN,
  OWNER,
  accessAnswer,
  canAdd,
  down,
  ledgerOf,
  mark,
  openGate,
  pass,
  savedKeys,
  sessionAnswer,
  setOnline,
  shows,
  silent,
  slow,
  installServer,
  visit,
} from '#src/testing/gateHarness.tsx'

const server = installServer()
const refresh = () => fireEvent.click(screen.getByRole('button', { name: 'Refresh data' }))

/** Ana signs in and the app opens on her ledger, live. */
async function anaOpens() {
  const source = appSource(ledgerOf(ANA))
  openGate(source)
  await pass()
  expect(shows(mark(ANA))).toBe(true)
  return source
}

describe('the key', () => {
  it('is the account and never the address, which may be null', async () => {
    server.status = sessionAnswer(ANA, { email: null })
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    expect(canAdd()).toBe(true)
    expect(savedKeys(server)).toEqual([`ledger:${ANA}`])
  })

  it('stays the account when the address changes, and the app is not built again', async () => {
    await visit(server, ANA)
    const asked = slow()
    server.status = asked.ask
    openGate(appSource(ledgerOf(ANA)))
    await pass(ACCESS_ANSWER_MS)
    const before = screen.getByText('Recent activity')
    asked.answer(sessionAnswer(ANA, { email: 'changed@example.com' }))
    await pass()
    expect(screen.getByText('Recent activity')).toBe(before)
    expect(savedKeys(server)).toEqual([`ledger:${ANA}`])
  })

  it('of a carried-over ledger is the address the old address saved it under', async () => {
    await visit(server, OWNER, accessAnswer(OWNER))
    server.status = silent
    openGate(appSource(ledgerOf(OWNER)))
    await pass(ACCESS_ANSWER_MS)
    expect(shows(mark(OWNER))).toBe(true)
  })

  it('is missing from an answer that names no account: it counts as no answer, and nothing is kept for it', async () => {
    server.status = sessionAnswer(ANA, { account: undefined })
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    expect(shows(mark(ANA))).toBe(false)
    expect(savedKeys(server)).toEqual([])
  })

  it('is not shown where the address would be, on a copy of someone who has none', async () => {
    await visit(server, ANA)
    server.status = down
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    fireEvent.click(screen.getAllByRole('button', { name: 'Settings' })[0]!)
    await pass()
    fireEvent.click(screen.getByRole('tab', { name: 'Account' }))
    await pass()
    expect(shows(ANA)).toBe(false)
  })
})

describe('two people on one browser', () => {
  it('never shows the copy of one to the other, from the first frame to the last', async () => {
    await visit(server, ANA)
    server.status = sessionAnswer(BEN)
    const source = appSource(ledgerOf(BEN))
    const read = source.readReferencePart.bind(source)
    let release = () => undefined as void
    const held = new Promise<void>((resolve) => (release = resolve))
    source.readReferencePart = () => held.then(read)

    let seen = false
    const watch = new MutationObserver(() => {
      seen ||= shows(mark(ANA))
    })
    watch.observe(document.body, { childList: true, subtree: true, characterData: true })
    openGate(source)
    await pass()
    release()
    await pass()
    watch.disconnect()

    expect(seen).toBe(false)
    expect(shows(mark(BEN))).toBe(true)
    expect(savedKeys(server)).toEqual([`ledger:${BEN}`])
  })

  it('takes one person’s copy off the screen when the late answer names the other', async () => {
    await visit(server, ANA)
    const asked = slow()
    server.status = asked.ask
    openGate(appSource(ledgerOf(BEN)))
    await pass(ACCESS_ANSWER_MS)
    expect(shows(mark(ANA))).toBe(true)

    asked.answer(sessionAnswer(BEN))
    await pass()
    expect(shows(mark(ANA))).toBe(false)
    expect(shows(mark(BEN))).toBe(true)
    expect(savedKeys(server)).toEqual([`ledger:${BEN}`])
  })

  it('opens no copy of someone else’s that is still there at a start with no network', async () => {
    await visit(server, ANA)
    // Ben signed in after that, and the store would not let Ana’s copy go.
    server.status = sessionAnswer(BEN)
    server.idb.failNext('getAllKeys')
    const source = appSource(ledgerOf(BEN), { readReferencePart: down })
    const view = openGate(source)
    await pass()
    view.unmount()
    expect(savedKeys(server)).toEqual([`ledger:${ANA}`])

    server.status = down
    setOnline(false)
    openGate(appSource(ledgerOf(BEN)))
    await pass()
    expect(shows(mark(ANA))).toBe(false)
    expect(screen.getByRole('heading', { name: 'You’re offline' })).toBeInTheDocument()
  })

  it('changes hands in a tab left open, once another tab has signed the other person in', async () => {
    const source = await anaOpens()
    // The other tab: Ben's session is now the browser's, and the page that opened for him says so.
    server.status = sessionAnswer(BEN)
    Object.assign(source, appSource(ledgerOf(BEN)))
    localStorage.setItem('keel:account', BEN)
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: 'keel:account', newValue: BEN })))
    await pass()
    expect(shows(mark(ANA))).toBe(false)
    expect(shows(mark(BEN))).toBe(true)
    expect(savedKeys(server)).toEqual([`ledger:${BEN}`])
  })

  it('changes hands when the tab is looked at again, for a browser that sent it no word while it slept', async () => {
    const source = await anaOpens()
    server.status = sessionAnswer(BEN)
    Object.assign(source, appSource(ledgerOf(BEN)))
    localStorage.setItem('keel:account', BEN)
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    await pass()
    expect(shows(mark(ANA))).toBe(false)
    expect(shows(mark(BEN))).toBe(true)
  })

  it('keeps nothing of one person’s under the other’s name: a read is made only once the server names who it is for', async () => {
    const source = await anaOpens()
    server.status = sessionAnswer(BEN)
    Object.assign(source, appSource(ledgerOf(BEN)))
    refresh()
    await pass(1000)
    expect(shows(mark(BEN))).toBe(true)
    expect(savedKeys(server)).toEqual([`ledger:${BEN}`])
  })

  it('saves nothing under one person’s name that was read after the other was signed in', async () => {
    const source = await anaOpens()
    const read = source.readReferencePart.bind(source)
    let release = () => undefined as void
    const held = new Promise<void>((resolve) => (release = resolve))
    source.readReferencePart = () => held.then(read)
    refresh()
    await pass()
    // The cookie is Ben's by the time the server answers, and this tab has not been told.
    source.dataset = ledgerOf(BEN)
    source.move()
    localStorage.setItem('keel:account', BEN)
    release()
    await pass(1000)
    expect(JSON.stringify(server.idb.stores.get('snapshots')?.get(`ledger:${ANA}`))).not.toContain(mark(BEN))
  })
})

describe('the old address', () => {
  it('keeps nothing new in the browser’s storage', async () => {
    server.status = accessAnswer(OWNER)
    openGate(appSource(ledgerOf(OWNER)))
    await pass()
    expect(localStorage.getItem('keel:account')).toBeNull()
  })

  it('asks who is signed in once, and not again on a refresh or when the app comes back to the front', async () => {
    const asked = vi.fn(accessAnswer(OWNER))
    server.status = asked
    openGate(appSource(ledgerOf(OWNER)))
    await pass()
    refresh()
    await pass(1000)
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    await pass()
    expect(asked).toHaveBeenCalledTimes(1)
  })
})
