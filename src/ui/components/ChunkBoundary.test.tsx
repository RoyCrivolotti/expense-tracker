import { act, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { holdUpdateReload, resetUpdateReloadHoldForTests } from '../hooks/updateReloadHold'
import { LeaveGuardContext } from '../nav/leaveGuardContext'
import { ChunkBoundary, PART_WAIT_MS } from './ChunkBoundary'
import { chunked } from './chunked'
import { RetryButton, SheetUnavailable } from './ChunkFallbacks'

const module = { Greeting: () => <p>Hello</p> }
const reload = vi.fn()
let answers = true
/** Set to hold the server's answer back, until it is called. */
let answer: (() => void) | null = null
const holdAnswer = () =>
  vi.stubGlobal('fetch', () => new Promise((resolve) => (answer = () => resolve(new Response('')))))

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  reload.mockClear()
  answers = true
  vi.stubGlobal('fetch', () => (answers ? Promise.resolve(new Response('')) : Promise.reject(new TypeError('offline'))))
  vi.stubGlobal('location', { ...window.location, href: 'http://localhost/', reload })
})
afterEach(() => {
  resetUpdateReloadHoldForTests()
  document.body.inert = false
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))
const press = () => fireEvent.click(screen.getByRole('button', { name: 'Again' }))

async function show(
  load: () => Promise<typeof module>,
  around: (part: ReactNode) => ReactNode = (part) => part,
) {
  const part = chunked(load, (m) => m.Greeting)
  const shown = render(
    around(
      <ChunkBoundary
        loading={<p>Loading</p>}
        fallback={(retry) => (
          <>
            <p>Not there</p>
            <RetryButton retry={retry}>Again</RetryButton>
          </>
        )}
      >
        <part.Component />
      </ChunkBoundary>,
    ),
  )
  await settle()
  return shown
}

describe('ChunkBoundary', () => {
  it('asks again in the page first, and nothing is reloaded when that brings it', async () => {
    await show(vi.fn().mockRejectedValueOnce(new Error('gone')).mockResolvedValue(module))
    expect(screen.getByText('Not there')).toBeInTheDocument()
    press()
    await settle()
    expect(screen.getByText('Hello')).toBeInTheDocument()
    expect(reload).not.toHaveBeenCalled()
  })

  it('reloads when asking again in the page fails too', async () => {
    await show(vi.fn().mockRejectedValue(new Error('gone')))
    press()
    await settle()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('stays, with a button that can be pressed again, when the server does not answer', async () => {
    answers = false
    await show(vi.fn().mockRejectedValue(new Error('gone')))
    press()
    await settle()
    expect(reload).not.toHaveBeenCalled()
    expect(screen.getByText('Not there')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Again' })).toHaveAttribute('aria-disabled', 'false')
  })

  it('asks before a reload that would drop unsaved edits', async () => {
    const guardLeave = vi.fn()
    await show(vi.fn().mockRejectedValue(new Error('gone')), (part) => (
      <LeaveGuardContext value={{ setWork: () => undefined, guardLeave }}>{part}</LeaveGuardContext>
    ))
    press()
    await settle()
    expect(reload).not.toHaveBeenCalled()
    ;(guardLeave.mock.calls[0]![0] as () => void)()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('does not reload over something opened since the press, and can be pressed again', async () => {
    holdAnswer()
    await show(vi.fn().mockRejectedValue(new Error('gone')))
    press()
    await settle()
    const release = holdUpdateReload()
    answer!()
    await settle()
    expect(reload).not.toHaveBeenCalled()
    release()
    press()
    await settle()
    answer!()
    await settle()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('does not reload over a form that is open in the page beside the message', async () => {
    await show(vi.fn().mockRejectedValue(new Error('gone')))
    holdUpdateReload()
    press()
    await settle()
    expect(reload).not.toHaveBeenCalled()
  })

  it('does not reload for somebody who has gone elsewhere meanwhile', async () => {
    holdAnswer()
    const { unmount } = await show(vi.fn().mockRejectedValue(new Error('gone')))
    press()
    await settle()
    unmount()
    answer!()
    await settle()
    expect(reload).not.toHaveBeenCalled()
  })

  it('reloads from a sheet that says so, also one that lies on another, and not over what is opened since', async () => {
    const part = chunked(vi.fn().mockRejectedValue(new Error('gone')), (m: typeof module) => m.Greeting)
    holdUpdateReload()
    render(
      <ChunkBoundary fallback={(retry) => <SheetUnavailable title="Not there" retry={retry} onClose={vi.fn()} />}>
        <part.Component />
      </ChunkBoundary>,
    )
    await settle()
    holdAnswer()
    const pressReload = () => fireEvent.click(screen.getByRole('button', { name: 'Reload' }))
    pressReload()
    await settle()
    const release = holdUpdateReload()
    answer!()
    await settle()
    expect(reload).not.toHaveBeenCalled()
    release()
    pressReload()
    await settle()
    answer!()
    await settle()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('says so when the part takes long, and shows the part when it comes after all', async () => {
    let come: (found: typeof module) => void = () => undefined
    await show(() => new Promise((resolve) => (come = resolve)))
    expect(screen.getByText('Loading')).toBeInTheDocument()
    await settle(PART_WAIT_MS)
    expect(screen.getByText('Not there')).toBeInTheDocument()
    expect(screen.queryByText('Loading')).not.toBeInTheDocument()
    press()
    press()
    await settle()
    expect(reload).toHaveBeenCalledTimes(1)
    come(module)
    await settle()
    expect(screen.getByText('Hello')).toBeInTheDocument()
  })
})
