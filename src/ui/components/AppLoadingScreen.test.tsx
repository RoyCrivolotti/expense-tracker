import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyGroupGrants } from '#src/domain/accessGroups.ts'
import { setMotionDisabledForTests } from '../hooks/motion'
import { OPENING_ANIMATION, resetOpeningAnimationForTests } from '../hooks/openingAnimation'
import { AppShell } from '../nav/AppShell'
import { AppLoadingScreen } from './AppLoadingScreen'
import { resetLoadingScreenFadeForTests } from './loadingScreenFade'

const delayOf = () => (screen.getByText('Keel').parentElement as HTMLElement).style.getPropertyValue('--appear-delay')
const swinging = (logo: HTMLElement) => logo.querySelector('g')?.getAttribute('class') ?? ''

describe('AppLoadingScreen', () => {
  beforeEach(() => {
    setMotionDisabledForTests(false)
    resetOpeningAnimationForTests()
    resetLoadingScreenFadeForTests()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    setMotionDisabledForTests(true)
  })

  it('says what it is waiting for and shows the mark standing still, with the name, hidden from a screen reader', () => {
    render(<AppLoadingScreen label="Loading expenses" />)

    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('Loading expenses')
    const logo = screen.getByTestId('logo')
    expect(swinging(logo)).toBe('')
    expect(logo.closest('[aria-hidden="true"]')).not.toBeNull()
    expect(screen.getByText('Keel').closest('[aria-hidden="true"]')).not.toBeNull()
  })

  it('takes up the fade where the access check left it when access is slow, so the mark does not blink', () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000)
    const access = render(<AppLoadingScreen label="Checking access" />)
    expect(delayOf()).toBe('120ms')
    clock.mockReturnValue(1640)
    access.rerender(<AppLoadingScreen label="Checking access" />)
    expect(delayOf()).toBe('120ms')
    access.unmount()

    render(<AppLoadingScreen label="Loading expenses" />)
    expect(delayOf()).toBe('-520ms')
  })

  it('keeps the rest of the hold when access answers inside it, so the mark does not pop in', () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000)
    render(<AppLoadingScreen label="Checking access" />).unmount()
    clock.mockReturnValue(1100)

    render(<AppLoadingScreen label="Loading expenses" />)
    expect(delayOf()).toBe('20ms')
  })

  it.runIf(OPENING_ANIMATION)('leaves the opening to the first shell that follows it', () => {
    const loading = render(<AppLoadingScreen />)
    loading.unmount()

    render(
      <AppShell activeId="dashboard" onSelect={() => {}} title="Keel" hubGrants={emptyGroupGrants()}>
        content
      </AppShell>,
    )
    for (const logo of screen.getAllByTestId('logo')) expect(swinging(logo)).toMatch(/swing/)
  })
})
