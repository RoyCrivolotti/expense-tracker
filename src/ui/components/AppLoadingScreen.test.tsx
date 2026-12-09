import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { emptyGroupGrants } from '#src/domain/accessGroups.ts'
import { setMotionDisabledForTests } from '../hooks/motion'
import { OPENING_ANIMATION, resetOpeningAnimationForTests } from '../hooks/openingAnimation'
import { AppShell } from '../nav/AppShell'
import { AppLoadingScreen } from './AppLoadingScreen'

const swinging = (logo: HTMLElement) => logo.querySelector('g')?.getAttribute('class') ?? ''

describe('AppLoadingScreen', () => {
  beforeEach(() => {
    setMotionDisabledForTests(false)
    resetOpeningAnimationForTests()
  })
  afterEach(() => {
    setMotionDisabledForTests(true)
  })

  it('tells a screen reader what it is waiting for and draws no mark of its own', () => {
    render(<AppLoadingScreen label="Loading expenses" />)

    expect(screen.getByRole('status')).toHaveTextContent('Loading expenses')
    expect(screen.queryByTestId('logo')).toBeNull()
  })

  it.runIf(OPENING_ANIMATION)('leaves the header its own opening when the wait is over', () => {
    render(<AppLoadingScreen />).unmount()

    render(
      <AppShell activeId="dashboard" onSelect={() => {}} title="Keel" hubGrants={emptyGroupGrants()}>
        content
      </AppShell>,
    )
    for (const logo of screen.getAllByTestId('logo')) expect(swinging(logo)).toMatch(/swing/)
  })
})
