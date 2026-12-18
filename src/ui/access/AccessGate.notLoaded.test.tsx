/** A sign-in that came back to an app that could not get the code to finish it. */
import { act, fireEvent, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { CANT_REACH } from '#src/boot/startMessages.ts'
import { ANA, installServer, ledgerOf, openGate, pass } from '#src/testing/gateHarness.tsx'
import { appSource } from '#src/testing/appSource.ts'
import * as arrival from './signInArrival'

installServer()
afterEach(() => vi.restoreAllMocks())

it('is told so with a button, and nobody is asked who is signed in', async () => {
  vi.spyOn(arrival, 'signInArrived').mockReturnValue(Promise.resolve(arrival.NOT_LOADED))
  openGate(appSource(ledgerOf(ANA)))
  await pass()
  expect(screen.getByText(CANT_REACH)).toBeInTheDocument()
  expect(fetch).not.toHaveBeenCalled()

  const reload = vi.fn()
  vi.stubGlobal('location', { ...window.location, reload })
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await act(() => vi.waitFor(() => expect(reload).toHaveBeenCalled()))
  expect(reload).toHaveBeenCalledTimes(1)
})
