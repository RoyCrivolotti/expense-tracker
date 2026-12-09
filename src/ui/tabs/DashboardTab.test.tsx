import { render, screen } from '@testing-library/react'
import { beforeAll, describe, expect, it } from 'vitest'
import { installFakeMatchMedia } from '#src/testing/fakeMatchMedia.ts'
import { makeDataset } from '#src/testing/factories.ts'
import { makeActions } from '#src/testing/makeActions.ts'
import { buildExpenseModel } from '../buildExpenseModel'
import { MoneyFormatProvider } from '../hooks/MoneyFormatProvider'
import { DashboardTab } from './DashboardTab'

beforeAll(() => {
  installFakeMatchMedia()
})

describe('DashboardTab on a new account', () => {
  it('draws the empty nest once, on recent transactions, and the diamond on the other empty cards', () => {
    render(
      <MoneyFormatProvider currencyCode="EUR" numberLocale="en-GB">
        <DashboardTab model={buildExpenseModel(makeDataset())} month="2026-12" actions={makeActions()} />
      </MoneyFormatProvider>,
    )

    expect(screen.getByText('No budgeted categories yet.')).toBeInTheDocument()
    expect(screen.getByText(/A long-range plan/)).toBeInTheDocument()
    expect(screen.getAllByTestId('logo')).toHaveLength(1)
    expect(screen.getAllByText('◇').length).toBeGreaterThanOrEqual(2)
  })
})
