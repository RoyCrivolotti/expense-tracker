import type { TransactionSeed } from './actions'

/** What the review view's "Never recommend…" shows and does. */
export interface SeedMute {
  /** The fixed words of the notification, "…" where something varies. Exactly what is muted. */
  words: string
  /** How many payments of this wording the person has added, by the list's latest read. */
  added: () => number
  /**
   * Holds the decision for the undo window and hands back the payment to show next, as "Don't add" does. `confirmed` is
   * true only from the second tap, which names the count.
   */
  mute: (confirmed: boolean) => TransactionSeed | undefined
}

/** The payments waiting, in the list's order, seen from the form's. Each call hands back the form to show, if any. */
export interface SeedQueue {
  /** Where this one sits: `at` counts from 1, and is 0 once it no longer waits. Read again whenever `watch` calls. */
  spot: () => { at: number; of: number }
  watch: (listener: () => void) => () => void
  /** Once this one is saved: the one after it, or at the end of the list the one before. */
  next: () => TransactionSeed | undefined
  /** "Don't add" for this one, then as `next`. */
  dontAdd: () => TransactionSeed | undefined
  /** Set when the payment's notification has a wording to mute. */
  mute?: SeedMute | undefined
  /** The one before or after, leaving this one waiting. */
  previous: () => TransactionSeed | undefined
  following: () => TransactionSeed | undefined
}

export type QueueSpot = ReturnType<SeedQueue['spot']>
