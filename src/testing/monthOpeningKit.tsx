/**
 * The Dashboard as a phone opens it, for tests about the month's chart: a ledger of given rows seen on a given day, and
 * what the key over the chart says.
 */
import { render, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { vi } from 'vitest'
import type { Transaction } from '#src/types.ts'
import { buildExpenseModel } from '#src/ui/buildExpenseModel.ts'
import { MoneyFormatProvider } from '#src/ui/hooks/MoneyFormatProvider.tsx'
import { DashboardTab } from '#src/ui/tabs/DashboardTab.tsx'
import { makeDataset, makeTransaction } from './factories'

/**
 * Draws `month` of a ledger of `transactions` as it is on `today`, inside whatever `around` puts about the page (who is
 * signed in, say). The test fakes the clock (`toFake: ['Date']`).
 */
export function drawMonth(
  transactions: Transaction[],
  month: string,
  today: string,
  { currency = 'EUR', locale = 'es-ES', rolloverDay = 1 } = {},
  around: (page: ReactElement) => ReactElement = (page) => page,
) {
  vi.setSystemTime(new Date(`${today}T12:00:00`))
  const dataset = makeDataset({ transactions })
  dataset.settings = { ...dataset.settings, budgetRolloverDay: rolloverDay }
  return render(
    around(
      <MoneyFormatProvider currencyCode={currency} numberLocale={locale}>
        <DashboardTab model={buildExpenseModel(dataset)} month={month} />
      </MoneyFormatProvider>,
    ),
  )
}

/** The key over the chart: each line's name with its figure. */
export const chartKey = () =>
  screen.queryAllByRole('listitem').flatMap((li) => (li.querySelector('strong') ? [li.textContent.trim()] : []))

/** A posted expense on `date`, in the calendar month of that date. */
export const spent = (
  id: number,
  date: string,
  amountCents: number,
  over: Partial<Transaction> = {},
) => makeTransaction({ id, date, budgetMonth: date.slice(0, 7), amountCents, ...over })
