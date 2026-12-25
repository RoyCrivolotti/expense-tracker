import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MoneyFormatProvider } from '#src/ui/hooks/MoneyFormatProvider.tsx'
import { SignalsCard } from './SignalsCard'

describe('SignalsCard, a month ready to count', () => {
  it('says its card statements are paid or settled, since a settled credit counts as well', () => {
    render(
      <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
        <SignalsCard signals={[{ kind: 'cashReady', tone: 'info', month: '2026-07' }]} onShowView={vi.fn()} />
      </MoneyFormatProvider>,
    )

    expect(screen.getByText('July 2026 is ready to count')).toBeInTheDocument()
    expect(
      screen.getByText('Its card statements are paid or settled. Enter the cash you hold to close the month.'),
    ).toBeInTheDocument()
  })
})
