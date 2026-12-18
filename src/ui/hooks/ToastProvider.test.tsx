import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NOT_SAVED } from '#src/data/apiClient.ts'
import { EXIT_MS, setMotionDisabledForTests } from './motion'
import { ToastProvider } from './ToastProvider'
import { useToast } from './useToast'

function Trigger({ message, tone }: { message: string; tone: 'info' | 'error' }) {
  const { showToast } = useToast()
  return (
    <button type="button" onClick={() => showToast(message, tone)}>
      go
    </button>
  )
}

beforeEach(() => {
  vi.useFakeTimers()
  setMotionDisabledForTests(true)
})
afterEach(() => {
  vi.useRealTimers()
})

describe('ToastProvider', () => {
  it('leaves it to the notice that is held up to say that the sign-in ended before a save', () => {
    render(
      <ToastProvider>
        <Trigger message={NOT_SAVED} tone="error" />
      </ToastProvider>,
    )
    act(() => screen.getByText('go').click())
    expect(screen.queryByText(NOT_SAVED)).toBeNull()
  })

  it('keeps an error up longer than a notice', () => {
    const { rerender } = render(
      <ToastProvider>
        <Trigger message="Saved" tone="info" />
      </ToastProvider>,
    )
    act(() => screen.getByText('go').click())
    expect(screen.getByRole('status').textContent).toBe('Saved')

    act(() => {
      vi.advanceTimersByTime(2600)
    })
    expect(screen.queryByRole('status')).toBeNull()

    rerender(
      <ToastProvider>
        <Trigger message="Something went wrong on our side" tone="error" />
      </ToastProvider>,
    )
    act(() => screen.getByText('go').click())
    act(() => {
      vi.advanceTimersByTime(2600)
    })
    expect(screen.getByRole('status').textContent).toBe('Something went wrong on our side')

    act(() => {
      vi.advanceTimersByTime(4000)
    })
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('keeps a toast with a button up long enough to find it, and runs what the button offers once', () => {
    const onAction = vi.fn()
    function WithUndo() {
      const { showToast } = useToast()
      return (
        <button
          type="button"
          onClick={() => showToast('Removed Horizon from the bar', 'info', { label: 'Undo', onAction })}
        >
          go
        </button>
      )
    }
    render(
      <ToastProvider>
        <WithUndo />
      </ToastProvider>,
    )
    act(() => screen.getByText('go').click())

    act(() => {
      vi.advanceTimersByTime(5500)
    })
    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument()

    act(() => screen.getByRole('button', { name: 'Undo' }).click())
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()

    act(() => screen.getByText('go').click())
    act(() => {
      vi.advanceTimersByTime(6100)
    })
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('turns an unhandled rejection into an error toast', () => {
    render(
      <ToastProvider>
        <span>app</span>
      </ToastProvider>,
    )

    act(() => {
      window.dispatchEvent(
        Object.assign(new Event('unhandledrejection'), {
          reason: new Error('boom'),
          promise: Promise.resolve(),
        }),
      )
    })

    expect(screen.getByRole('status').textContent).toMatch(/Something went wrong/)
  })
})

describe('held toasts', () => {
  const onAction = vi.fn()
  const undo = { label: 'Undo', onAction }
  function Triggers() {
    const { showToast, dismissToast } = useToast()
    return (
      <>
        <button onClick={() => showToast('First\nwith details', 'success', undo, { heldAs: 'one' })}>hold one</button>
        <button onClick={() => showToast('Second', 'success', undo, { heldAs: 'two' })}>hold two</button>
        <button onClick={() => showToast('Passing', 'error')}>pass</button>
        <button onClick={() => showToast('About the app', 'info', undo, { heldAs: 'app', underSheets: true })}>
          hold app
        </button>
        <button onClick={() => dismissToast?.('one')}>dismiss one</button>
      </>
    )
  }
  const press = (...names: string[]) => names.forEach((name) => act(() => screen.getByText(name).click()))
  const shown = () => screen.queryAllByRole('status').map((el) => el.textContent)
  beforeEach(() => {
    onAction.mockReset()
    render(
      <ToastProvider>
        <Triggers />
      </ToastProvider>,
    )
  })

  it('stay up until their caller takes them down, each on its own', () => {
    press('hold one', 'hold two')
    act(() => void vi.advanceTimersByTime(60_000))
    expect(shown()).toEqual(['Firstwith detailsUndo', 'SecondUndo'])

    press('dismiss one')
    expect(shown()).toEqual(['SecondUndo'])
    press('dismiss one')
    expect(shown()).toEqual(['SecondUndo'])
  })

  it('are marked to wait out of sight under a sheet only when their caller asks for that', () => {
    press('hold one', 'hold app')
    const [one, app] = screen.getAllByRole('status')
    expect(app!.className).toMatch(/underSheets/)
    expect(one!.className).not.toMatch(/underSheets/)
  })

  it('are joined by a passing toast, which still goes by itself', () => {
    press('hold one', 'pass')
    expect(shown()).toEqual(['Passing', 'Firstwith detailsUndo'])

    act(() => void vi.advanceTimersByTime(6_000))
    expect(shown()).toEqual(['Firstwith detailsUndo'])
  })

  it('stay up when their words are tapped, and run their own button', () => {
    press('hold one', 'hold two', 'First')
    expect(shown()).toHaveLength(2)
    expect(onAction).not.toHaveBeenCalled()

    act(() => screen.getByRole('button', { name: 'Undo: First' }).click())
    expect(onAction).toHaveBeenCalledOnce()
  })

  it('are inert while they leave, and take no focus as they come', () => {
    setMotionDisabledForTests(false)
    const button = screen.getByText('hold two')
    button.focus()
    press('hold one', 'hold two')
    expect(button).toHaveFocus()

    press('dismiss one')
    const leaving = screen.getByText('First')
    expect(leaving.closest('[inert]')).not.toBeNull()
    act(() => void vi.advanceTimersByTime(EXIT_MS.fold))
    expect(screen.queryByText('First')).toBeNull()
    expect(screen.getByText('Second').closest('[inert]')).toBeNull()
  })
})
