/**
 * What a purchase from the page came to, from the server's claims first and the app's word after (`purchase.ts`). Only a
 * claim the server answered for the person, with them now entitled, is a purchase: the app's word chooses only what is
 * said when there is none.
 */
import type { Claim, StoreVisit } from '#src/native/purchase.ts'
import { troubleWords, type StoreWords } from '#src/native/storeWords.ts'
import { BACK, CONFIRMING, NOT_RUNNING, THANK_YOU, UNCONFIRMED, WAITING } from './purchaseWords'

export type Outcome =
  /** The app has handed over a purchase and the server is being asked about it. */
  | { kind: 'confirming' }
  | { kind: 'thanks' }
  /** Bought earlier, and found again on this Apple account. */
  | { kind: 'back' }
  /** Apple has it and the server could not answer for it: claimed again by itself, until `stopped`. */
  | { kind: 'unconfirmed'; stopped?: boolean }
  /** The server says the purchase is the person's, and that it no longer lets them write: ended, or refunded. */
  | { kind: 'not-running' }
  /** Ask to Buy, or a bank: nothing comes until someone approves. */
  | { kind: 'waiting' }
  /** It is another Keel account's. */
  | { kind: 'elsewhere' }
  /** Nothing was bought, and only the page can say why. */
  | { kind: 'trouble'; words: StoreWords }

/** Outcomes that are said in a card at the head of the tab; the rest are a question over the page. */
export type CardOutcome = Extract<
  Outcome,
  { kind: 'confirming' | 'thanks' | 'back' | 'unconfirmed' | 'waiting' | 'not-running' }
>
export type SheetOutcome = Extract<Outcome, { kind: 'elsewhere' | 'trouble' }>

export const inCard = (outcome: Outcome | null): outcome is CardOutcome =>
  outcome !== null && outcome.kind !== 'elsewhere' && outcome.kind !== 'trouble'

/** What the claims alone say, with whether what was found had been bought before. Null: nothing to say. */
export function claimsSay(
  claims: readonly Claim[],
  foundAgain = false,
): Outcome | null {
  if (claims.some((claim) => claim.said === 'theirs' && claim.entitled)) return { kind: foundAgain ? 'back' : 'thanks' }
  if (claims.some((claim) => claim.said === 'elsewhere')) return { kind: 'elsewhere' }
  if (claims.some((claim) => claim.said === 'not-yet')) return { kind: 'unconfirmed' }
  if (claims.some((claim) => claim.said === 'theirs')) return { kind: 'not-running' }
  return null
}

/** What a tap on Subscribe came to. */
export function visitSays({ app, claims }: StoreVisit): Outcome | null {
  const said = claimsSay(claims, app.outcome === 'restored' || app.outcome === 'alreadySubscribed')
  if (said) return said
  if (app.outcome === 'awaitingApproval') return { kind: 'waiting' }
  const words = troubleWords('subscribe', app)
  return words ? { kind: 'trouble', words } : null
}

/** What the card says first, for the one announcement a screen reader makes of each change. */
export function announced(outcome: CardOutcome | null): string {
  switch (outcome?.kind) {
    case undefined:
      return ''
    case 'confirming':
      return CONFIRMING
    case 'thanks':
      return THANK_YOU
    case 'back':
      return BACK
    case 'unconfirmed':
      return UNCONFIRMED.title
    case 'waiting':
      return WAITING.title
    case 'not-running':
      return NOT_RUNNING.title
  }
}
