import type { LedgerPartsSource } from './dataSource'
import { MAX_ROWS_PER_REQUEST, type ReferencePart } from '../domain/data/ledgerParts'

/** The oldest month of more rows than one request returns, which cannot be read as rows (`planRowRanges` refuses it). */
const oversizedMonthOf = ({ months, rowsPerMonth }: ReferencePart): string | undefined =>
  months.find((month) => (rowsPerMonth[month] ?? 0) > MAX_ROWS_PER_REQUEST)

/** The read of a reference that names a month too large to open. `month` is that month (`YYYY-MM`). */
export class OversizedMonthError extends Error {
  readonly month: string

  constructor(month: string) {
    super(`${month} holds more rows than one request returns`)
    this.name = 'OversizedMonthError'
    this.month = month
  }
}

/**
 * `source`, refusing a ledger that cannot be opened: the first reference it reads is checked, and when one month is
 * too large to read, `refuse` is told which and the read fails, so the session that asked opens nothing. The size of
 * the ledger is not a reason: it is held as the hydration policy says. The check rides on the read the session makes
 * anyway, so the reference is read once to open and nothing waits for it that would not have. Only the first read that
 * answers is checked: a month that outgrows the bound in a session that is open is refused at the next start.
 */
export function refusingOversizedMonth<S extends LedgerPartsSource>(
  source: S,
  refuse: (month: string) => void,
): S {
  let unchecked = true
  return {
    ...source,
    readReferencePart: async () => {
      const reference = await source.readReferencePart()
      if (!unchecked) return reference
      unchecked = false
      const month = oversizedMonthOf(reference)
      if (month === undefined) return reference
      refuse(month)
      throw new OversizedMonthError(month)
    },
  }
}
