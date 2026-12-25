import { fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setMotionDisabledForTests } from './hooks/motion'
import { dashboardReady, open, sourceFor, storeWith } from '#src/testing/tipsHarness.tsx'

const goTo = (tab: string) => fireEvent.click(screen.getAllByRole('button', { name: tab })[0]!)
const wide = () => screen.getByRole('main').className.includes('contentGoals')

/** A screen on which only these media queries match. */
function screenMatching(...queries: string[]) {
  vi.mocked(window.matchMedia).mockImplementation(
    (query: string) =>
      ({
        matches: queries.includes(query),
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }) as unknown as MediaQueryList,
  )
}

describe('the page width of the Dashboard', () => {
  beforeEach(() => setMotionDisabledForTests(true))

  it('takes the wider page Goals uses once its columns start, at 75em', async () => {
    screenMatching('(min-width: 75em)')
    open(sourceFor(storeWith({ tipsSeen: [] })))
    await dashboardReady()

    expect(wide()).toBe(true)
    goTo('Transactions')
    expect(wide()).toBe(false)
  })

  it('keeps the usual page below that, where it is one column', async () => {
    screenMatching()
    open(sourceFor(storeWith({ tipsSeen: [] })))
    await dashboardReady()

    expect(wide()).toBe(false)
  })
})
