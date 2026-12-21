/**
 * A person, as the `users` table holds them, and the four functions every rule about them is written in.
 *
 * `owner`, the key a person's data is stored under, is not a column: it is `ownerOf` the row. A ledger carried over
 * from before the app had its own sign-in is keyed by the address it was created under (`legacyOwner`); everyone else
 * is keyed `u<id>`. An address always holds `@`, so the two forms never collide and `userKeyOf` can tell them apart.
 *
 * No other code reads `legacyOwner` or `welcomedAt` to decide anything: it asks `isCarriedOver` or `hasStartedLedger`.
 * That keeps the protection of a carried-over ledger a property of the row rather than a check each path has to
 * remember, and a test (`scripts/userColumnsGuard.test.ts`) fails if another file names the columns.
 */
export interface User {
  id: number
  /** The address a carried-over ledger is keyed by; null for everyone who signed up through the app. */
  legacyOwner: string | null
  /** The latest address a provider gave. Display and contact only, never a key. */
  email: string | null
  /** Non-null means free access, and says why. */
  freeReason: string | null
  notEntitledSince: string | null
  /** When the person started a ledger. */
  welcomedAt: string | null
  /** When Keel's free month began (`functions/_shared/entitlement/freeMonth.ts`); null when none has. */
  freeMonthBeganAt: string | null
  createdAt: string
}

/** What `userKeyOf` finds a person by: their number, or the address their carried-over ledger is keyed by. */
export type UserKey = { id: number } | { legacyOwner: string }

const NUMBERED = /^u[1-9][0-9]*$/

export function ownerOf(user: User): string {
  return user.legacyOwner ?? `u${user.id}`
}

/**
 * The inverse of `ownerOf`. Anything that is not exactly `u` and a number, a number too large to hold exactly included,
 * is read as an address, which only a carried-over row can match.
 */
export function userKeyOf(owner: string): UserKey {
  if (NUMBERED.test(owner)) {
    const id = Number(owner.slice(1))
    if (Number.isSafeInteger(id)) return { id }
  }
  return { legacyOwner: owner }
}

export function isCarriedOver(user: User): boolean {
  return user.legacyOwner !== null
}

/** A carried-over ledger has been started by definition, whatever `welcomedAt` holds. */
export function hasStartedLedger(user: User): boolean {
  return isCarriedOver(user) || user.welcomedAt !== null
}
