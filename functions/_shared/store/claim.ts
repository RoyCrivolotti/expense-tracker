/**
 * `POST /api/store/apple/transactions { transactionId }`: the app reports a purchase, and Keel asks Apple about it,
 * ties it to the person who asked if the rule in `bindSubscription.ts` allows, and answers their entitlement.
 *
 * In order: the store is on; the request is counted (20 a minute per person); the body is exactly a transaction id;
 * Apple confirms the transaction; it is one Keel sells; whose it is, for which Apple may be asked about another person's
 * period, and a refund of it stored for them; the bind; Apple's full answer is stored; the purchase is stamped at Apple
 * with the caller's newest tag. Every refusal before the bind stores nothing for the caller.
 */
import {
  AppleApiError,
  appleFailureOf,
  isAppleTransactionId,
  type AppleStoreApi,
  type AppleTransaction,
} from '../apple/appleStoreApi'
import type { AppleStoreSettings } from '../apple/appleStore'
import { getEntitlement } from '../entitlement/entitlement'
import { NotThisPersonsSubscription } from '../entitlement/writeAppleAnswer'
import { HttpError, json, readJson } from '../http'
import { bindToCaller, bindingFor, storedForBinding, type Binding } from './bindSubscription'
import { bindingOfTagged, recheckWithApple, type Recheck } from './recheck'
import { answerFromTransaction, foreignField } from './storeAnswers'
import {
  countStoreRequest,
  refusal,
  storeCaller,
  storeOff,
  storeSettings,
  tryAgain,
  type StoreDeps,
  type StoreHandler,
} from './storeRoute'
import { newestStoreToken, personOfTag } from './storeTokens'

/** Far more than `{ "transactionId": "<64 digits>" }`, so a body that is not one is a 400, not a 413. */
const MAX_BODY_BYTES = 16 * 1024

/** The one thing read from the request. Anything else in the body, or an id that is not Apple's shape, is a 400. */
function transactionIdOf(body: unknown): string {
  const fields = typeof body === 'object' && body !== null && !Array.isArray(body) ? Object.keys(body) : []
  const id =
    fields.length === 1 && fields[0] === 'transactionId' ? (body as { transactionId: unknown }).transactionId : null
  if (!isAppleTransactionId(id)) {
    throw new HttpError(
      400,
      'The body is { "transactionId": "<Apple’s transaction id, digits only>" } and nothing else',
    )
  }
  return id
}

/** The refusal when the purchase is someone else's. The page turns the code into the sentence that says what to do. */
const boundElsewhere = () =>
  refusal(409, 'bound_elsewhere', 'This purchase belongs to another Keel sign-in, the one it was first made with.')

export function claimRoute(deps: StoreDeps): StoreHandler {
  return async ({ request, env, data }) => {
    const settings = storeSettings(env)
    const apple = await deps.apple(env, request)
    if (apple === null) throw storeOff()
    const caller = storeCaller(data)
    const now = deps.now()
    await countStoreRequest(env.DB, caller, now)
    const transactionId = transactionIdOf(await readJson<unknown>(request, MAX_BODY_BYTES))

    let transaction: AppleTransaction
    try {
      transaction = await apple.getTransactionInfo(transactionId)
    } catch (e) {
      return appleRefused(appleFailureOf(e), caller, 'transaction')
    }
    const foreign = foreignField(transaction, settings)
    if (foreign !== null) return refusal(422, foreign, 'This purchase is not one Keel sells')

    const db = env.DB
    let binding: Binding
    try {
      binding = await bindingOf(db, apple, caller, transaction, settings, now)
    } catch (e) {
      return historyFailed(appleFailureOf(e), caller)
    }
    if (binding.kind === 'elsewhere') return boundElsewhere()
    if (binding.kind !== 'held') {
      const bound = await bindToCaller(db, caller, answerFromTransaction(transaction, now), binding, now)
      if (!bound) return boundElsewhere()
    }

    let latest: Recheck
    try {
      latest = await storeLatest(db, apple, caller, transaction, settings, now)
    } catch (e) {
      if (e instanceof NotThisPersonsSubscription) return boundElsewhere()
      throw e
    }
    if (binding.kind !== 'held') await stamp(db, apple, caller, transaction, latest, now)
    return json({ entitlement: latest.entitlement ?? (await getEntitlement(db, caller, now)) })
  }
}

/** Whose the purchase is. Without the caller's own tag it moves nothing, so the stored row alone decides. */
async function bindingOf(
  db: D1Database,
  apple: AppleStoreApi,
  caller: number,
  transaction: AppleTransaction,
  settings: AppleStoreSettings,
  now: Date,
): Promise<Binding> {
  const tagPerson = await personOfTag(db, transaction.appAccountToken)
  if (tagPerson === caller) return bindingOfTagged(db, apple, caller, transaction, settings, now)
  const stored = await storedForBinding(db, transaction.originalTransactionId)
  return bindingFor({ caller, tagPerson, stored, transaction, now })
}

/**
 * Apple's full answer, stored through `recheckWithApple`, and what came of it; nothing held when Apple could
 * not give it. The binding stands either way: the row holds what the claimed transaction said, and the next refresh or
 * sweep completes it.
 */
async function storeLatest(
  db: D1Database,
  apple: AppleStoreApi,
  caller: number,
  transaction: AppleTransaction,
  settings: AppleStoreSettings,
  now: Date,
): Promise<Recheck> {
  const { originalTransactionId, environment } = transaction
  try {
    const held = { originalTransactionId, environment, holder: caller }
    const latest = await recheckWithApple(db, apple, held, settings, now)
    if (latest.outcome === 'not-held') {
      console.warn(`store: Apple's statuses for person ${caller}'s claim did not hold the subscription as claimed`)
    }
    return latest
  } catch (e) {
    if (!(e instanceof AppleApiError)) throw e
    appleRefused(appleFailureOf(e), caller, 'statuses')
    return { outcome: 'not-held', entitlement: null }
  }
}

/**
 * Stamps the purchase at Apple with the caller's newest tag, so from now on it names them even if it was bought
 * untagged. Sent only once the bind read back as the caller's. The stamp lands on the subscription's latest purchase,
 * which may be one another person has yet to claim, so it is sent only when Apple's full answer about that purchase was
 * taken as the caller's. Without it the purchase keeps the tag it has. A failure changes nothing: the binding in Keel
 * decides.
 */
async function stamp(
  db: D1Database,
  apple: AppleStoreApi,
  caller: number,
  transaction: AppleTransaction,
  latest: Recheck,
  now: Date,
): Promise<void> {
  if (latest.entitlement === null) return
  const tag = await newestStoreToken(db, caller, now)
  if (transaction.appAccountToken?.toLowerCase() === tag) return
  try {
    await apple.setAppAccountToken(transaction.originalTransactionId, tag, transaction.environment)
  } catch (e) {
    const kind = e instanceof AppleApiError ? e.kind : 'error'
    console.warn(`store: stamping person ${caller}'s purchase at Apple failed (${kind}); the binding stands`)
  }
}

/** Always "try again": a "not found" is about the history here, not the purchase, which Apple has just confirmed. */
function historyFailed(
  failure: ReturnType<typeof appleFailureOf>,
  caller: number,
): Response {
  return appleRefused(failure === 'not_found' ? 'try_again' : failure, caller, 'history')
}

/** The answer to a failed Apple call: 404 for "not found", 503 for anything else, with a log line for a refusal. */
function appleRefused(
  failure: ReturnType<typeof appleFailureOf>,
  caller: number,
  call: string,
): Response {
  if (failure === 'not_found') return refusal(404, 'not_found', 'The App Store does not know this purchase')
  if (failure === 'refused') console.error(`store: Apple refused the ${call} call for person ${caller}`)
  return tryAgain()
}
