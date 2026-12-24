import { fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { setMotionDisabledForTests } from './hooks/motion'
import { dashboardReady, open, sourceFor, storeWith } from '#src/testing/tipsHarness.tsx'

const goTo = (tab: string) => fireEvent.click(screen.getAllByRole('button', { name: tab })[0]!)
const compact = () => screen.getByRole('main').className.includes('contentCompact')

describe('the room under the last row of a tab', () => {
  beforeEach(() => setMotionDisabledForTests(true))

  it('lets the last row of Analytics, as of Dashboard and Transactions, scroll clear of the add button', async () => {
    open(sourceFor(storeWith({ tipsSeen: [] })))
    await dashboardReady()
    expect(compact()).toBe(false)

    goTo('Transactions')
    expect(compact()).toBe(false)

    goTo('Analytics')
    await screen.findByRole('tab', { name: 'Overview' })
    expect(compact()).toBe(false)

    // Goals has no add button, so it keeps the short room.
    goTo('Goals')
    expect(compact()).toBe(true)
  })
})
