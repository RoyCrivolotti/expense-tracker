/**
 * Deleting the account from Settings, Account, through the whole app on a host of the app's own sign-in. What it must
 * never do: show anything of the person once they are gone, let the screen that says so be replaced before it is read,
 * or appear at the old address at all.
 */
import { act, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accountHere } from '#src/data/accountHere.ts'
import { appSource } from '#src/testing/appSource.ts'
import {
  ANA,
  OWNER,
  accessAnswer,
  installServer,
  json,
  ledgerOf,
  openGate,
  pass,
  ranOut,
  savedKeys,
  sessionAnswer,
  setOnline,
  shows,
} from '#src/testing/gateHarness.tsx'
import * as words from '../settings/deleteWords'
import { ENDED_ACCOUNT, OFFLINE_SIGN_OUT } from '../settings/sessionWords'
import { noteProof, proofShown, showDeleted } from './accountDeleting'
import { reasonLine } from './signInWords'

const server = installServer()
const FIRST = { signIns: [{ provider: 'google', email: 'name@example.com', first: true }] }
const removed = () => json({ error: 'gone', code: 'removed' }, 401, { 'WWW-Authenticate': 'Keel-Session-Ended' })
const deleteButton = () => screen.getAllByRole('button', { name: 'Delete account' })[0]!
const isOff = (each: HTMLElement) => each.getAttribute('aria-disabled') === 'true'
const asked = (
  path: string,
  method = 'GET',
) =>
  (vi.mocked(fetch).mock.calls as [string, RequestInit?][]).filter(
    ([url, init]) => url === path && (init?.method ?? 'GET') === method,
  ).length

/** Answers the account routes: what is left, and the deletion, after which the server says the person is gone. */
function serveAccount() {
  const rest = vi.mocked(fetch).getMockImplementation()!
  vi.mocked(fetch).mockImplementation((url, init) => {
    if (url !== '/api/account') return rest(url, init)
    if (init?.method !== 'DELETE') return Promise.resolve(json({ renewing: [], captureKey: false }))
    server.status = () => Promise.resolve(removed())
    return Promise.resolve(json({ ok: true, renewing: [], captureKey: false, photosLeft: 0, appleTold: true }))
  })
}

async function goToAccount() {
  fireEvent.click(screen.getAllByRole('button', { name: 'Settings' })[0]!)
  await pass()
  fireEvent.click(screen.getByRole('tab', { name: 'Account' }))
  await pass()
}

afterEach(() => {
  act(() => showDeleted(null))
  proofShown()
})

describe('deleting the account', () => {
  it('back from the trip, opens on the last question in Settings, and then shows only that it is done', async () => {
    server.status = sessionAnswer(ANA, FIRST)
    serveAccount()
    noteProof({ proved: true })
    openGate(appSource(ledgerOf(ANA)))
    await pass(500)
    const sheet = screen.getByRole('alertdialog')
    expect(within(sheet).getByRole('heading', { name: words.LAST_TITLE })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Account', selected: true })).toBeInTheDocument()
    expect(savedKeys(server)).toEqual([`ledger:${ANA}`])

    fireEvent.click(within(sheet).getByRole('button', { name: 'Delete account' }))
    await pass(500)
    expect(screen.getByRole('heading', { name: words.DELETED_TITLE })).toBeInTheDocument()
    expect(screen.queryByRole('navigation')).toBeNull()
    expect(savedKeys(server)).toEqual([])
    expect(accountHere()).toBe('')
    // Whatever asks the server now hears that the account is gone; the screen stays until it is read.
    await pass(5000)
    expect(screen.getByRole('heading', { name: words.DELETED_TITLE })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: words.DONE }))
    await pass(500)
    expect(shows(reasonLine('removed'))).toBe(true)
    expect(asked('/api/account', 'DELETE')).toBe(1)
  })

  it('offline, the button is off and the card says so once', async () => {
    server.status = sessionAnswer(ANA, FIRST)
    serveAccount()
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    await goToAccount()
    setOnline(false)
    act(() => void window.dispatchEvent(new Event('offline')))
    await pass()
    expect(shows(OFFLINE_SIGN_OUT[1])).toBe(true)
    expect(isOff(deleteButton())).toBe(true)
    fireEvent.click(deleteButton())
    await pass()
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('on a saved copy whose sign-in has ended, the button is off and the card says why', async () => {
    server.status = sessionAnswer(ANA, FIRST)
    serveAccount()
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    server.status = ranOut
    fireEvent.click(screen.getByRole('button', { name: 'Refresh data' }))
    await pass(1000)
    await goToAccount()
    expect(shows(ENDED_ACCOUNT[1])).toBe(true)
    expect(isOff(deleteButton())).toBe(true)
  })

  it('at the old address, none of it is there, and nothing of it is asked', async () => {
    server.status = accessAnswer(OWNER)
    serveAccount()
    openGate(appSource(ledgerOf(OWNER)))
    await pass()
    await goToAccount()
    expect(screen.getByText('Signed in as')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: words.DELETE_ACCOUNT })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Delete account' })).toBeNull()
    expect(asked('/api/account')).toBe(0)
  })
})
