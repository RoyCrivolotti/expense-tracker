/**
 * Subscribing from the iPhone app, from the tap to the server's answer. Two parts speak and only one is believed: the app
 * says what happened on the phone, which chooses the words, and the server says who may write, after asking Apple
 * itself about each transaction the app names. So an app that makes one up, or names someone else's, changes nothing
 * (docs/IOS-PURCHASE.md, "Who is believed").
 */
import { STORE_CLAIM_MS, STORE_TAG_MS, within } from '#src/data/answerLimits.ts'
import { ApiError, isSignInWanted, req } from '#src/data/apiClient.ts'
import {
  acknowledge,
  failed,
  openStore,
  restoreInApp,
  unfinishedInApp,
  whyNoStore,
  type StoreOutcome,
} from './storeOps'

/** The server's answer about one transaction. */
export type Claim =
  /** It is this person's, and `entitled` is what the server says of them now, which an old purchase leaves at no. */
  | { id: string; said: 'theirs'; entitled: boolean }
  /** It belongs to another Keel account. */
  | { id: string; said: 'elsewhere' }
  /** It is nothing Keel sells. */
  | { id: string; said: 'not-keels' }
  /** No final answer yet. The app keeps it, and it is claimed again at the next start. */
  | { id: string; said: 'not-yet' }

export interface StoreVisit {
  /** What happened on the phone. It proves nothing. */
  app: StoreOutcome
  /** What the server said of everything the app handed over, what was just bought first. */
  claims: Claim[]
}

const post = { method: 'POST', headers: { 'content-type': 'application/json' } }

async function claimOne(id: string): Promise<Claim> {
  try {
    const { entitlement } = await req<{ entitlement?: { entitled?: boolean } }>('/api/store/apple/transactions', {
      ...post,
      body: JSON.stringify({ transactionId: id }),
    })
    return { id, said: 'theirs', entitled: entitlement?.entitled === true }
  } catch (error) {
    const { status, body } = error instanceof ApiError ? error : { status: 0, body: null }
    if (status === 409 && (body as { code?: unknown } | null)?.code === 'bound_elsewhere')
      return { id, said: 'elsewhere' }
    if (status === 422) return { id, said: 'not-keels' }
    return { id, said: 'not-yet' }
  }
}

/**
 * Claims each transaction, one after another, and lets the app forget it only on a final answer. A refusal is one: the
 * app would otherwise offer it at every start for good.
 */
async function claim(ids: string[]): Promise<Claim[]> {
  const claims: Claim[] = []
  for (const id of new Set(ids)) {
    const answer = await within<Claim>(claimOne(id), STORE_CLAIM_MS, { id, said: 'not-yet' })
    claims.push(answer)
    if (answer.said !== 'not-yet') await acknowledge(id)
  }
  return claims
}

/**
 * What the app named is claimed first and at once, since its own list of unfinished purchases may not hold it for long.
 * The list is asked for after every answer, a cancel included: the app names one purchase at most, and there can be
 * another.
 */
async function settle(app: StoreOutcome): Promise<StoreVisit> {
  const named = 'ids' in app ? await claim(app.ids) : []
  const seen = new Set(named.map(({ id }) => id))
  const others = (await unfinishedInApp()).filter((id) => !seen.has(id))
  return { app, claims: [...named, ...(await claim(others))] }
}

/** The tag the purchase carries, the server's word for this person at this moment, or why there is none. */
async function tagHere(): Promise<string | StoreOutcome> {
  const asked = req<{ token?: unknown }>('/api/store/token', { method: 'POST' }).then(
    ({ token }) => (typeof token === 'string' ? token : failed('failed')),
    (error: unknown) => failed(error instanceof ApiError || isSignInWanted(error) ? 'failed' : 'keel-unreachable'),
  )
  return within(asked, STORE_TAG_MS, failed('keel-unreachable'))
}

/**
 * For a tap on Subscribe. The screen opens over the page, which hears nothing until it has gone. `onHanded` is told when
 * the app has handed over transactions, before the server is asked about them: the purchase is not confirmed until then.
 */
export async function subscribe(onHanded?: () => void): Promise<StoreVisit> {
  const none = await whyNoStore()
  if (none) return { app: none, claims: [] }
  const tag = await tagHere()
  if (typeof tag !== 'string') return { app: tag, claims: [] }
  const app = await openStore(tag)
  if ('ids' in app) onHanded?.()
  return settle(app)
}

/** For a tap on Restore. */
export const restorePurchases = async (): Promise<StoreVisit> => settle(await restoreInApp())

/**
 * For a start of the page in the app, and each return to the front: a purchase whose page had gone, one approved
 * since, or one the server could not be asked about.
 */
export const claimUnfinished = async (): Promise<Claim[]> => claim(await unfinishedInApp())

/**
 * Asks the server to ask Apple again about the person's subscriptions (`POST /api/store/apple/refresh`): after Apple's own
 * sheet, where they may have cancelled or changed the plan, and while a renewal is not yet heard of. The server asks at
 * most once in 10 minutes per subscription, and a refusal or a failure changes nothing, so nothing waits on it.
 */
export async function refreshWithApple(): Promise<void> {
  await req('/api/store/apple/refresh', { method: 'POST' }).catch(() => undefined)
}
