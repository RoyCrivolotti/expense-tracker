import type { LedgerSource } from './dataSource'
import { MAX_ROWS_PER_REQUEST, type ReferencePart } from '../domain/data/ledgerParts'
import { startingFrom } from './priorReference'

/** `oversizedMonth` is the month (`YYYY-MM`) that keeps the ledger from being opened, and `ledger` the source to open it from. */
export type Chosen = { oversizedMonth: string } | { ledger: LedgerSource }

/** Only a browser that says it is offline is: where there is no `navigator.onLine` to ask, the network is tried. */
const isOnline = (): boolean => typeof navigator === 'undefined' || navigator.onLine !== false

/** The oldest month of more rows than one request returns, which cannot be read as rows (`planRowRanges` refuses it). */
const oversizedMonthOf = ({ months, rowsPerMonth }: ReferencePart): string | undefined =>
  months.find((month) => (rowsPerMonth[month] ?? 0) > MAX_ROWS_PER_REQUEST)

/**
 * Whether this ledger can be opened: it can unless one month is too large to read. The size of the ledger is not a
 * reason: it is held in full or as a window as the hydration policy says. The reference read to find out answers the
 * session's first read of it, so it is read once. Offline, or when that read fails, the session gets the source as it
 * is: its own open reads again, shows this owner's snapshot or says what went wrong.
 */
export async function chooseLedger(source: LedgerSource): Promise<Chosen> {
  if (!isOnline()) return { ledger: source }
  try {
    const reference = await source.readReferencePart()
    const oversizedMonth = oversizedMonthOf(reference)
    return oversizedMonth ? { oversizedMonth } : { ledger: startingFrom(source, reference) }
  } catch {
    return { ledger: source }
  }
}
