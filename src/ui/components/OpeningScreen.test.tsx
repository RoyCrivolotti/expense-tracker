import { act, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EXIT_MS, setMotionDisabledForTests } from '../hooks/motion'
import { emptyGroupGrants } from '#src/domain/accessGroups.ts'
import { OPENING_ANIMATION, resetOpeningAnimationForTests } from '../hooks/openingAnimation'
import { markOpeningCoverUp } from '../hooks/openingCover'
import { AppShell } from '../nav/AppShell'
import { AppLoadingScreen } from './AppLoadingScreen'
import { OpeningScreen } from './OpeningScreen'
import { OPENING_MS, resetOpeningForTests, STILL_HOLD_MS } from './openingOnce'

const egg = () => screen.getByTestId('logo').querySelector('g > path')!.getAttribute('class') ?? ''
const swing = () => screen.getByTestId('logo').querySelector('g')!.getAttribute('class') ?? ''
const shown = () => screen.queryByTestId('logo') !== null

/** Runs the frames the browser would draw: each one `requestAnimationFrame` callbacks, then a paint. */
let frames: FrameRequestCallback[] = []
function nextFrame(): void {
  const due = frames
  frames = []
  act(() => {
    for (const callback of due) callback(performance.now())
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  frames = []
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => frames.push(callback))
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
  resetOpeningForTests()
  setMotionDisabledForTests(false)
})
afterEach(() => {
  setMotionDisabledForTests(true)
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('OpeningScreen', () => {
  it('draws the nest alone and starts the egg only after a frame has been painted', () => {
    render(<OpeningScreen />)
    expect(egg()).toMatch(/poised/)
    expect(swing()).toBe('')

    nextFrame()
    expect(egg()).toMatch(/poised/)
    expect(swing()).toBe('')

    nextFrame()
    expect(egg()).not.toMatch(/poised/)
    expect(egg()).toMatch(/growBrief/)
    expect(swing()).toMatch(/swingBrief/)
  })

  it('stays until the egg has settled when the app is ready at once, then fades out', () => {
    render(<OpeningScreen />)
    nextFrame()
    nextFrame()

    act(() => void vi.advanceTimersByTime(OPENING_MS - 1))
    expect(shown()).toBe(true)
    act(() => void vi.advanceTimersByTime(1))
    const screenClass = screen.getByTestId('logo').closest('div[aria-hidden]')!.className
    expect(screenClass).toMatch(/leaving/)
    // A view that fades in again as it leaves would blink out first.
    expect(screenClass).not.toMatch(/later/)
    act(() => void vi.advanceTimersByTime(EXIT_MS.fade))
    expect(shown()).toBe(false)
  })

  it('counts the time from the paint, not from the mount', () => {
    render(<OpeningScreen />)
    act(() => void vi.advanceTimersByTime(OPENING_MS))
    act(() => void vi.advanceTimersByTime(EXIT_MS.fade))
    expect(shown()).toBe(true)
    expect(screen.getByTestId('logo').closest('div[aria-hidden]')!.className).not.toMatch(/leaving/)
  })

  it('stays while the app waits past the opening, across one wait handing over to the next, then leaves', () => {
    function App() {
      const [phase, setPhase] = useState<'access' | 'data' | 'ready'>('access')
      ;(globalThis as { setPhase?: typeof setPhase }).setPhase = setPhase
      return (
        <>
          {phase === 'access' && <AppLoadingScreen key="access" label="Checking access" />}
          {phase === 'data' && <AppLoadingScreen key="data" label="Loading expenses" />}
          {phase === 'ready' && <p>App</p>}
          <OpeningScreen />
        </>
      )
    }
    const setPhase = (phase: 'access' | 'data' | 'ready') =>
      act(() => (globalThis as { setPhase?: (p: typeof phase) => void }).setPhase!(phase))

    render(<App />)
    nextFrame()
    nextFrame()
    act(() => void vi.advanceTimersByTime(OPENING_MS + EXIT_MS.fade))
    expect(shown()).toBe(true)

    setPhase('data')
    act(() => void vi.advanceTimersByTime(EXIT_MS.fade))
    expect(shown()).toBe(true)
    expect(screen.getByTestId('logo').closest('div[aria-hidden]')!.className).not.toMatch(/leaving/)

    setPhase('ready')
    act(() => void vi.advanceTimersByTime(EXIT_MS.fade))
    expect(shown()).toBe(false)
    expect(screen.getByText('App')).toBeInTheDocument()
  })

  it('plays the opening once a page load, and shows a later wait with the mark still', () => {
    function App({ waiting }: { waiting: boolean }) {
      return (
        <>
          {waiting && <AppLoadingScreen />}
          <OpeningScreen />
        </>
      )
    }
    const app = render(<App waiting={false} />)
    nextFrame()
    nextFrame()
    act(() => void vi.advanceTimersByTime(OPENING_MS))
    act(() => void vi.advanceTimersByTime(EXIT_MS.fade))
    expect(shown()).toBe(false)

    app.rerender(<App waiting />)
    expect(swing()).toBe('')
    expect(egg()).not.toMatch(/poised|grow/)
    expect(screen.getByTestId('logo').closest('div[aria-hidden]')!.className).toMatch(/later/)
  })

  it('holds the mark still under reduced motion, only long enough not to flash', () => {
    setMotionDisabledForTests(true)
    render(<OpeningScreen />)
    expect(egg()).not.toMatch(/poised|grow/)
    nextFrame()
    nextFrame()
    expect(swing()).toBe('')
    act(() => void vi.advanceTimersByTime(STILL_HOLD_MS - 1))
    expect(shown()).toBe(true)
    act(() => void vi.advanceTimersByTime(1))
    expect(shown()).toBe(false)
  })

  it('keeps the mark where it was centred when the viewport grows under it', () => {
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(812)
    render(<OpeningScreen />)
    const view = screen.getByTestId('logo').closest('div[aria-hidden]') as HTMLElement
    expect(view.style.getPropertyValue('--opening-centre')).toBe('406px')

    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(874)
    act(() => void window.dispatchEvent(new Event('resize')))
    nextFrame()
    nextFrame()
    expect(view.style.getPropertyValue('--opening-centre')).toBe('406px')
  })

  it('centres the mark again when the phone is turned', () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(390)
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(812)
    render(<OpeningScreen />)
    const view = screen.getByTestId('logo').closest('div[aria-hidden]') as HTMLElement

    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(844)
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(390)
    act(() => void window.dispatchEvent(new Event('resize')))
    expect(view.style.getPropertyValue('--opening-centre')).toBe('195px')
  })

  it.runIf(OPENING_ANIMATION)('holds the header opening back until the screen fades, so it is seen whole', () => {
    resetOpeningAnimationForTests()
    // As main.tsx does: the cover is marked before the render, and the screen is drawn after the app.
    markOpeningCoverUp()
    render(
      <>
        <AppShell activeId="dashboard" onSelect={() => {}} title="Keel" hubGrants={emptyGroupGrants()}>
          content
        </AppShell>
        <OpeningScreen />
      </>,
    )
    const header = () => screen.getAllByTestId('logo').filter((logo) => logo.closest('header'))
    const swinging = () => header().every((logo) => /swing/.test(logo.querySelector('g')?.getAttribute('class') ?? ''))
    expect(header()).toHaveLength(1)
    expect(swinging()).toBe(false)

    nextFrame()
    nextFrame()
    act(() => void vi.advanceTimersByTime(OPENING_MS - 1))
    expect(swinging()).toBe(false)
    act(() => void vi.advanceTimersByTime(1))
    const cover = screen.getAllByTestId('logo').find((logo) => !logo.closest('header, aside'))
    expect(cover!.closest('div[aria-hidden]')!.className).toMatch(/leaving/)
    expect(swinging()).toBe(true)
  })

  it('tells the stylesheet how long the egg takes, the same time the screen holds', () => {
    render(<OpeningScreen />)
    const view = screen.getByTestId('logo').closest('div[aria-hidden]') as HTMLElement
    expect(view.style.getPropertyValue('--motion-logo-opening-brief')).toBe(`${OPENING_MS}ms`)
  })
})
