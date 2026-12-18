import { act, render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setMotionDisabledForTests } from '../hooks/motion'
import { ToastProvider } from '../hooks/ToastProvider'
import { useToast, type ToastApi } from '../hooks/useToast'
import { ToastsOf } from './ToastsOf'

let toasts: ToastApi
function App() {
  const api = useToast()
  useEffect(() => {
    toasts = api
  }, [api])
  return null
}

const page = (
  open: boolean,
  apart: boolean,
) => (
  <ToastProvider>
    {open ? (
      <ToastsOf apart={apart}>
        <App />
      </ToastsOf>
    ) : null}
  </ToastProvider>
)

beforeEach(() => setMotionDisabledForTests(true))
afterEach(() => setMotionDisabledForTests(false))

/** The app says two things, closes, and then says one more, as a request that fails late does. */
function saidAndClosed(apart: boolean) {
  const { rerender } = render(page(true, apart))
  act(() => {
    toasts.showToast('Dismissed Corner cafe', 'success', undefined, { heldAs: 'review:1' })
    toasts.showToast('Deleted Corner cafe')
  })
  expect(screen.getAllByText(/Corner cafe/)).toHaveLength(2)
  rerender(page(false, apart))
}

describe('the toasts of an app that closes', () => {
  it('go with it, held or passing, and none comes after, where the next person may be another', () => {
    saidAndClosed(true)
    expect(screen.queryByText(/Corner cafe/)).toBeNull()
    act(() => toasts.showToast('Could not dismiss Corner cafe'))
    expect(screen.queryByText(/Corner cafe/)).toBeNull()
  })

  it('stay where a page only ever has one person', () => {
    saidAndClosed(false)
    expect(screen.getAllByText(/Corner cafe/)).toHaveLength(2)
    act(() => toasts.showToast('Could not dismiss Corner cafe'))
    expect(screen.getByText('Could not dismiss Corner cafe')).toBeInTheDocument()
  })
})
