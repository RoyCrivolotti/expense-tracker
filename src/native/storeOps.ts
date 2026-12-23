/**
 * The store ops of the channel to the iPhone app (docs/IOS-PURCHASE.md), each with what can come of it as one named
 * outcome. An outcome says what happened on the phone and is only for choosing words: whether the person may write is the
 * server's to say (`purchase.ts`). An app that cannot do an op, or answers what this page does not know, is an outcome
 * too, so nothing here throws and nobody waits for an app that will not answer.
 */
import { appHere, askApp } from './keelChannel'

/** Why nothing came of it. */
export type StoreProblem =
  /** The page is in a browser, where Keel sells nothing. */
  | 'no-app'
  /** This app and this page do not know each other's ways: a newer app is the thing to try. */
  | 'update-app'
  /** Keel's own server could not be reached as the purchase began. The page's word: no app says it. */
  | 'keel-unreachable'
  /** Apple could not be reached. */
  | 'offline'
  /** This iPhone may not buy (Screen Time, or whoever manages it). */
  | 'not-allowed'
  /** The plans are not sold in this Apple account's country. */
  | 'not-sold-here'
  /** A sheet or a question is on screen already, or Apple is still busy with the last one. */
  | 'busy'
  /** No tap was behind it, as far as the app can tell. */
  | 'no-click'
  | 'failed'

export type StoreOutcome =
  /**
   * Apple handed over these transactions: bought now, found by Restore, or running already on this Apple account, which
   * opens no screen. Any of them may be another Keel user's.
   */
  | { outcome: 'purchased' | 'restored' | 'alreadySubscribed'; ids: string[] }
  /** Someone else has to approve it. No second answer comes: the purchase is in `unfinishedInApp` once they have. */
  | { outcome: 'awaitingApproval' }
  | { outcome: 'cancelled' }
  | { outcome: 'nothingToRestore' }
  /** Apple's own sheet for changing or cancelling has closed. */
  | { outcome: 'managed' }
  /** `told`: it failed on the purchase screen, which said so, and the person has closed it since. */
  | { outcome: 'failed'; why: StoreProblem; told: boolean }

const APPS_WORDS: readonly StoreProblem[] = ['offline', 'not-allowed', 'not-sold-here', 'busy', 'no-click']

export const failed = (
  why: StoreProblem,
  told = false,
): StoreOutcome => ({ outcome: 'failed', why, told })

/** The app's word as one of the page's. */
function problemOf(word: unknown): StoreProblem {
  if (word === 'unknown-op') return 'update-app'
  return APPS_WORDS.find((known) => known === word) ?? 'failed'
}

/** The ids in an answer that have the shape of Apple's, which is all the server takes. */
function idsOf({ transactions }: Record<string, unknown>): string[] {
  if (!Array.isArray(transactions)) return []
  return transactions
    .map((one: unknown) => (one as { transactionId?: unknown } | null)?.transactionId)
    .filter((id): id is string => typeof id === 'string' && /^\d{1,64}$/.test(id))
}

function outcomeOf(did: Record<string, unknown>): StoreOutcome {
  const { outcome, why } = did
  switch (outcome) {
    case 'purchased':
    case 'restored':
    case 'alreadySubscribed': {
      const ids = idsOf(did)
      return ids.length > 0 ? { outcome, ids } : failed('failed')
    }
    case 'awaitingApproval':
    case 'cancelled':
    case 'nothingToRestore':
      return { outcome }
    case 'failed':
      return failed(problemOf(why), true)
    default:
      return failed('update-app')
  }
}

/** Why the app can be asked nothing, or null when it can. */
export async function whyNoStore(): Promise<StoreOutcome | null> {
  const app = await appHere()
  if (app === 'ready') return null
  return failed(app === 'none' ? 'no-app' : 'update-app')
}

async function run(
  op: string,
  read: (did: Record<string, unknown>) => StoreOutcome,
  fields?: Record<string, unknown>,
): Promise<StoreOutcome> {
  const none = await whyNoStore()
  if (none) return none
  const answer = await askApp(op, fields)
  return 'did' in answer ? read(answer.did) : failed(problemOf(answer.error))
}

/**
 * Opens the purchase screen, or finds that this Apple account has a subscription already. It resolves when the screen has
 * gone, which is as long as the person takes; the app gives Apple's plans 20 seconds to load before it opens.
 * `tag` is the server's, asked for at that moment.
 */
export const openStore = (tag: string): Promise<StoreOutcome> => run('openStore', outcomeOf, { token: tag })

/** Asks Apple again what this Apple account owns. Apple may ask for its password. */
export const restoreInApp = (): Promise<StoreOutcome> => run('restore', outcomeOf)

/** Apple's own sheet for changing the plan or cancelling. What was done there only the server can find out. */
export const manageInApp = (): Promise<StoreOutcome> => run('manage', () => ({ outcome: 'managed' }))

/**
 * What the phone holds that the server has not answered for. An empty list says only that there is nothing to claim now,
 * and never that a purchase is settled or that there was none. After a reload it waits for a purchase that the page before
 * left under way, so nothing on screen may wait for it.
 */
export async function unfinishedInApp(): Promise<string[]> {
  if (await whyNoStore()) return []
  const answer = await askApp('unfinished')
  return 'did' in answer ? idsOf(answer.did) : []
}

/** Tells the app that the server's answer about a transaction is final. One it no longer holds needs no telling. */
export async function acknowledge(id: string): Promise<void> {
  await askApp('ack', { transactionId: id })
}
