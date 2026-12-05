/**
 * A switch for trying the window on a ledger of any size: `?window=3` in the address holds the ledger as a window of
 * that many months with data, however few rows it has, and it is kept for the rest of the tab's session.
 * `?window=off` forgets it. Only a development or staging build honours it, so a window can be tried on staging data
 * of any size: a production build ignores both the address and anything kept, and the size policy decides as it always
 * does.
 */
import type { HydrationPolicy } from '../domain/ledger'

export const LEDGER_WINDOW_KEY = 'expenses-ledger-window'

/** No ledger has this many rows or fewer, so every ledger is held as a window (`holdsAsWindow`). */
const EVERY_LEDGER = -1

export interface LedgerWindowInput {
  /** A development or staging build, where the switch is honoured. */
  checking: boolean
  /** The address's query string, `?window=3` and so on. */
  search: string
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
}

/** A whole number of months from 1 to 999, as the address writes it, or null for anything else. */
function monthsOf(value: string | null | undefined): number | null {
  return value != null && /^[1-9]\d{0,2}$/.test(value) ? Number(value) : null
}

/** The window length asked for, from the address or kept from an earlier one, or null when there is none. */
export function readLedgerWindow({ checking, search, storage }: LedgerWindowInput): number | null {
  if (!checking) return null
  const asked = new URLSearchParams(search).get('window')
  const months = monthsOf(asked)
  try {
    if (asked === 'off') storage?.removeItem(LEDGER_WINDOW_KEY)
    else if (months !== null) storage?.setItem(LEDGER_WINDOW_KEY, String(months))
    else return monthsOf(storage?.getItem(LEDGER_WINDOW_KEY))
  } catch {
    // A browser that refuses storage (a private window, blocked site data) keeps only what the address said.
  }
  return months
}

/** The size policy for a window of `months` months, whatever the ledger's size. */
export function windowOf(months: number): HydrationPolicy {
  return { fullBelowRows: EVERY_LEDGER, dataMonths: months }
}

/** The policy the switch asks for in this tab, or undefined when it asks for none or the build does not honour it. */
export function currentWindowPolicy(): HydrationPolicy | undefined {
  let storage: LedgerWindowInput['storage'] = null
  try {
    storage = window.sessionStorage
  } catch {
    // Reading sessionStorage itself throws in some privacy modes; the address alone then decides.
  }
  const months = readLedgerWindow({
    checking: import.meta.env.DEV || import.meta.env.MODE === 'staging',
    search: window.location.search,
    storage,
  })
  return months === null ? undefined : windowOf(months)
}
