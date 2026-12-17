/**
 * The menu that leads to the owner's other apps, which are behind Cloudflare Access: it is for the old address alone.
 */
import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { appSource } from '#src/testing/appSource.ts'
import {
  OWNER,
  accessAnswer,
  down,
  ledgerOf,
  mark,
  openGate,
  pass,
  sessionAnswer,
  shows,
  installServer,
  visit,
} from '#src/testing/gateHarness.tsx'

const server = installServer()

describe('the menu of the other apps', () => {
  const menu = () => screen.queryByRole('button', { name: 'Open navigation' }) !== null

  it('is there at the old address, and on its saved copy', async () => {
    await visit(server, OWNER, accessAnswer(OWNER))
    server.status = accessAnswer(OWNER)
    const live = openGate(appSource(ledgerOf(OWNER)))
    await pass()
    expect(menu()).toBe(true)
    live.unmount()
    server.status = down
    openGate(appSource(ledgerOf(OWNER)))
    await pass()
    expect(menu()).toBe(true)
  })

  it('is not on a host of the app’s own sign-in, nor on a copy saved there, whoever it is for', async () => {
    await visit(server, OWNER, sessionAnswer(OWNER))
    server.status = sessionAnswer(OWNER)
    const live = openGate(appSource(ledgerOf(OWNER)))
    await pass()
    expect(menu()).toBe(false)
    live.unmount()
    server.status = down
    openGate(appSource(ledgerOf(OWNER)))
    await pass()
    expect(shows(mark(OWNER))).toBe(true)
    expect(menu()).toBe(false)
  })
})
