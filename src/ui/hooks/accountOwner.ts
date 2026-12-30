import { createContext, useContext } from 'react'

/**
 * Who is signed in. A browser can be used by more than one person, so what it keeps about what a ledger holds
 * (the series stopped, the suggestions dismissed, the setup skipped) is kept for one person and not for the device.
 */
export const AccountOwnerContext = createContext<string | undefined>(undefined)

export const useAccountOwner = (): string | undefined => useContext(AccountOwnerContext)

/** The keys such settings are kept under, which `ownerKey` makes one person's. */
export const OWNER_KEYS = {
  stopped: 'expense:stopped-recurring',
  dismissed: 'expense:dismissed-recurring',
  onboardingSkipped: 'exp-onboarding-skipped',
  /** The id of this device's push subscription row, so the card knows it is this device's. */
  pushDevice: 'expense:push-device',
  /** What the Dashboard's chart sets the month against: a typical month, or the one before. */
  monthChartAgainst: 'expense:month-chart-against',
} as const

/**
 * The key the capture card keeps its steps under. Not one of `OWNER_KEYS`: the bare keys of those are dropped at start-up
 * (`forgetUnownedSettings`), and this one is handed to whoever is signed in first instead.
 */
export const CAPTURE_SETUP_KEY = 'expenses-capture-setup'

const PERSON_KEYS = [...Object.values(OWNER_KEYS), CAPTURE_SETUP_KEY] as const
type PersonKey = (typeof PERSON_KEYS)[number]

/** `base` for `owner`. With no one signed in (the demo, a test) it is `base` itself, as it was for everyone before. */
export const ownerKey = (
  base: PersonKey,
  owner: string | undefined,
): string => (owner ? `${base}:${owner}` : base)

/**
 * Removes what earlier builds kept under keys that named no one. It cannot be told whose it is, and it is not
 * read for anyone, so a second person on the same browser never sees the first one's.
 */
export function forgetUnownedSettings(): void {
  for (const key of Object.values(OWNER_KEYS)) {
    try {
      localStorage.removeItem(key)
    } catch {
      /* storage that refuses a removal has nothing to remove */
    }
  }
}

/**
 * Removes the per-person settings of everyone who used this browser, for a session that was ended on purpose. The page
 * may not know whose it was, and what is left of anyone's names things in their ledger. Only `signedIn`'s stay: whoever
 * has signed in since. `ownerKey` takes no key that is not removed here.
 */
export function forgetEveryonesSettings(signedIn: string | null = null): void {
  try {
    for (const key of Object.keys(localStorage)) {
      const base = PERSON_KEYS.find((known) => key === known || key.startsWith(`${known}:`))
      if (base && !(signedIn && key === ownerKey(base, signedIn))) localStorage.removeItem(key)
    }
  } catch {
    /* storage that refuses a removal has nothing to remove */
  }
}
