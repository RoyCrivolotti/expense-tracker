/** What `removeUser` (`removeUser.ts`) throws when a rule does not let it remove somebody. */
import type { StillRenewing } from '../entitlement/subscriptionRepository'

/** Why nobody was removed. */
type RefusedWhy =
  /** There is no such person: never was, or already removed. */
  | 'gone'
  /** The ledger is from before the app had its own sign-in, which nothing but the operator may remove. */
  | 'carried-over'
  /** It is the operator's own ledger, which nobody removes, the operator included. */
  | 'operator'
  /** The ledger is from the old address, and without `OWNER_EMAIL` nothing says whether it is the operator's. */
  | 'operator-unknown'
  /** Apple may still charge them, for an app they could no longer open. `renewing` lists what for. */
  | 'renewing'
  /** They have photos and the `RECEIPTS` bucket is not bound, so the photos would stay with nothing naming them. */
  | 'no-photo-store'
  /** Their free month began, and without `FREE_MONTH_NOTE_KEY` the note that keeps it from being given twice cannot be written. */
  | 'no-note-key'
  /** Their free month began, and `FREE_MONTH_NOTE_KEY` is not the key this database's notes are kept under. */
  | 'wrong-note-key'

/** The setting to look at, for the refusals that a missing one causes. */
const SETTING: Partial<Record<RefusedWhy, string>> = {
  'no-photo-store': ' (RECEIPTS is not bound)',
  'no-note-key': ' (FREE_MONTH_NOTE_KEY is not set or too short)',
  'wrong-note-key': ' (FREE_MONTH_NOTE_KEY is not the key this database keeps its notes under)',
  'operator-unknown': ' (OWNER_EMAIL is not set)',
}

/** Thrown, never returned, so that a caller cannot take a refusal for a removal. Nothing was changed. */
export class RemovalRefused extends Error {
  readonly why: RefusedWhy
  readonly renewing: readonly StillRenewing[]
  constructor(
    userId: number,
    why: RefusedWhy,
    renewing: readonly StillRenewing[] = [],
  ) {
    super(`person ${userId} was not removed: ${why}${SETTING[why] ?? ''}`)
    this.name = 'RemovalRefused'
    this.why = why
    this.renewing = renewing
  }
}
