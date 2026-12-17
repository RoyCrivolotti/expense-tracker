/**
 * At a host of the app's own sign-in, which this browser has been told of, a server that does not answer or answers with
 * an error is said in the app's own words, with only a way to try again; offline with nothing saved is as it was.
 */
import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { noteAccountHere } from '#src/data/accountHere.ts'
import { ACCESS_ANSWER_MS } from '#src/data/answerLimits.ts'
import { appSource } from '#src/testing/appSource.ts'
import {
  ANA,
  down,
  installServer,
  json,
  ledgerOf,
  openGate,
  pass,
  setOnline,
  shows,
} from '#src/testing/gateHarness.tsx'

const server = installServer()
const buttons = () => screen.queryAllByRole('button').map((button) => button.textContent)

describe('the new address, when it cannot say who is signed in', () => {
  it('with no answer, says it cannot reach Keel and offers only to try again', async () => {
    noteAccountHere(ANA)
    server.status = down
    openGate(appSource(ledgerOf(ANA)))
    await pass(ACCESS_ANSWER_MS)
    expect(shows('Can’t reach Keel')).toBe(true)
    expect(shows('Check your connection, then try again.')).toBe(true)
    expect(buttons()).toEqual(['Try again'])
  })

  it('answered with an error, says something went wrong in Keel and not the error', async () => {
    noteAccountHere(ANA)
    server.status = () => Promise.resolve(json({ error: 'D1_ERROR: no such table' }, 500))
    openGate(appSource(ledgerOf(ANA)))
    await pass()
    expect(shows('Something went wrong in Keel')).toBe(true)
    expect(shows(/D1_ERROR/)).toBe(false)
    expect(buttons()).toEqual(['Try again'])
  })

  it('offline with nothing saved, says what it says today', async () => {
    noteAccountHere(ANA)
    setOnline(false)
    server.status = down
    openGate(appSource(ledgerOf(ANA)))
    await pass(ACCESS_ANSWER_MS)
    expect(shows('You’re offline')).toBe(true)
  })
})
