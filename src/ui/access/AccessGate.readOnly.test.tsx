/**
 * An account that may not write, on a host of the app's own sign-in: the app is read-only with its data live, says so in
 * one line, and keeps its copy. The old address, whose answer says nothing of it, stays writable.
 */
import { act, fireEvent, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { req } from '#src/data/apiClient.ts'
import { appSource } from '#src/testing/appSource.ts'
import {
  ANA,
  NOT_ENTITLED,
  OWNER,
  accessAnswer,
  canAdd,
  json,
  ledgerOf,
  mark,
  openGate,
  pass,
  savedKeys,
  sessionAnswer,
  setOnline,
  shows,
  installServer,
} from '#src/testing/gateHarness.tsx'

const READ_ONLY = 'Keel is read-only for this account.'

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

describe('an account that may not write', () => {
  it.each([
    ['is not entitled', NOT_ENTITLED],
    ['has no entitlement in the answer', { entitlement: undefined }],
    ['has one that says something other than true', { entitlement: { entitled: 'yes' } }],
  ])('is read-only when it %s, with its data live and kept', async (_, extra) => {
    server.status = sessionAnswer(ANA, extra)
    await anaOpens()
    expect(shows(READ_ONLY)).toBe(true)
    expect(canAdd()).toBe(false)
    expect(shows('Showing saved data')).toBe(false)
    expect(savedKeys(server)).toEqual([`ledger:${ANA}`])
  })

  it('becomes read-only where it is when a write is answered 402, with no reload and the copy kept', async () => {
    const source = await anaOpens()
    const before = screen.getByText('Recent activity')
    const reads = source.calls.length
    expect(shows(READ_ONLY)).toBe(false)

    server.other = () =>
      Promise.resolve(json({ error: 'A subscription is needed', code: 'subscription_required' }, 402))
    await expect(req('/api/expenses/transactions', { method: 'POST' })).rejects.toThrow()
    await pass()
    expect(shows(READ_ONLY)).toBe(true)
    expect(canAdd()).toBe(false)
    expect(screen.getByText('Recent activity')).toBe(before)
    expect(source.calls).toHaveLength(reads)
    expect(savedKeys(server)).toEqual([`ledger:${ANA}`])
  })

  it('can write again once a refresh finds that it may', async () => {
    server.status = sessionAnswer(ANA, NOT_ENTITLED)
    await anaOpens()
    server.status = sessionAnswer(ANA)
    refresh()
    await pass(1000)
    expect(shows(READ_ONLY)).toBe(false)
    expect(canAdd()).toBe(true)
  })

  it('says only that it is offline while it is', async () => {
    server.status = sessionAnswer(ANA, NOT_ENTITLED)
    await anaOpens()
    setOnline(false)
    act(() => void window.dispatchEvent(new Event('offline')))
    await pass()
    expect(shows("You're offline")).toBe(true)
    expect(shows(READ_ONLY)).toBe(false)
  })
})

describe('the old address', () => {
  it('stays writable: its answer has no `via` and no entitlement', async () => {
    server.status = accessAnswer(OWNER)
    openGate(appSource(ledgerOf(OWNER)))
    await pass()
    expect(canAdd()).toBe(true)
    expect(shows(READ_ONLY)).toBe(false)
  })

  it('stays writable through a 402, which nothing there sends', async () => {
    server.status = accessAnswer(OWNER)
    openGate(appSource(ledgerOf(OWNER)))
    await pass()
    server.other = () => Promise.resolve(json({ error: 'no' }, 402))
    await expect(req('/api/expenses/transactions', { method: 'POST' })).rejects.toThrow()
    await pass()
    expect(canAdd()).toBe(true)
  })
})
