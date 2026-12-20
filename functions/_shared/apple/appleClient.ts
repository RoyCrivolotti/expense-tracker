import {
  notificationHistoryPageFromAppleAnswer,
  subscriptionStatusesFromAppleAnswer,
  testNotificationTokenFromAppleAnswer,
  transactionHistoryPageFromAppleAnswer,
  transactionInfoFromAppleAnswer,
} from './applePayloads'
import type { AppleAnswerSource } from './applePayloads'
import { importApplePrivateKey } from './appleRequestToken'
import type { AppleKeyIdentity } from './appleRequestToken'
import { AppleApiError, isAppleTransactionId, isUuid } from './appleStoreApi'
import type {
  AppleCallOptions,
  AppleEnvironment,
  AppleNotificationHistory,
  AppleNotificationHistoryQuery,
  AppleNotificationRecord,
  AppleStoreApi,
  AppleTransaction,
  AppleTransactionHistoryQuery,
} from './appleStoreApi'
import { appleTransport, parsedAnswer } from './appleTransport'
import type { AppleRequest, AppleTransport, AppleTransportDeps } from './appleTransport'

export { APPLE_HOSTS, TRANSACTION_ID_NOT_FOUND, APPLE_TIMEOUT_MS, consoleAppleLogger } from './appleTransport'
export type { AppleCallName, AppleLogLine, AppleLogger } from './appleTransport'

/** Apple pages both its histories 20 at a time; this many pages bounds one walk. */
export const APPLE_HISTORY_MAX_PAGES = 50

export interface AppleClientConfig extends AppleKeyIdentity {
  /** The In-App Purchase key's `.p8` contents (a Pages secret). */
  privateKey: string
  /** Whether Apple's sandbox may be asked at all. Off, no call goes to the sandbox host, the fallback included. */
  acceptSandbox: boolean
  /** The app's numeric Apple id, checked against production answers that carry one; null to skip the check. */
  appAppleId: number | null
}

export interface AppleClientDeps extends AppleTransportDeps {
  maxHistoryPages?: number
}

function required(
  value: string,
  name: string,
): string {
  if (value.trim() === '') throw new Error(`Apple client needs ${name}`)
  return value.trim()
}

function identityOf(config: AppleClientConfig): AppleKeyIdentity {
  return {
    keyId: required(config.keyId, 'a key id'),
    issuerId: required(config.issuerId, 'an issuer id'),
    bundleId: required(config.bundleId, 'a bundle id'),
  }
}

function checkTransactionId(id: string): string {
  if (!isAppleTransactionId(id)) throw new TypeError('Not an Apple transaction id')
  return id
}

function historyBody(query: AppleNotificationHistoryQuery): object {
  if (query.transactionId !== undefined && query.notificationType !== undefined) {
    throw new TypeError('Apple takes a transaction id or a notification type, not both')
  }
  return {
    startDate: query.startDate,
    endDate: query.endDate,
    ...(query.transactionId !== undefined && { transactionId: checkTransactionId(query.transactionId) }),
    ...(query.notificationType !== undefined && { notificationType: query.notificationType }),
    ...(query.onlyFailures !== undefined && { onlyFailures: query.onlyFailures }),
  }
}

/** Every page of the history: the same body each time, with Apple's token for the next page. */
async function notificationHistory(
  ask: (request: AppleRequest) => Promise<unknown>,
  query: AppleNotificationHistoryQuery,
  from: AppleAnswerSource,
  maxPages: number,
): Promise<AppleNotificationHistory> {
  const body = historyBody(query)
  const notifications: AppleNotificationRecord[] = []
  let next = ''
  for (let page = 0; page < maxPages; page += 1) {
    const path = `/inApps/v1/notifications/history${next && `?paginationToken=${encodeURIComponent(next)}`}`
    const answer = await ask({ name: 'getNotificationHistory', environment: from.host, method: 'POST', path, body })
    const read = notificationHistoryPageFromAppleAnswer(answer, from)
    notifications.push(...read.notifications)
    if (read.nextPage === null) return { notifications, truncated: false }
    next = read.nextPage
  }
  return { notifications, truncated: true }
}

/**
 * Every page of the customer's subscriptions, or an error: a history cut short could lack the one transaction that
 * matters. Apple sorts by when a transaction last changed, oldest first, so one that changes meanwhile comes again later.
 */
async function transactionHistory(
  ask: (request: AppleRequest) => Promise<unknown>,
  { transactionId, purchasedBefore }: AppleTransactionHistoryQuery,
  from: AppleAnswerSource,
  maxPages: number,
): Promise<AppleTransaction[]> {
  const base = `/inApps/v2/history/${checkTransactionId(transactionId)}?productType=AUTO_RENEWABLE&endDate=${purchasedBefore}`
  const transactions: AppleTransaction[] = []
  let next = ''
  for (let page = 0; page < maxPages; page += 1) {
    const path = `${base}${next && `&revision=${encodeURIComponent(next)}`}`
    const answer = await ask({ name: 'getTransactionHistory', environment: from.host, method: 'GET', path })
    const read = transactionHistoryPageFromAppleAnswer(answer, from)
    transactions.push(...read.transactions)
    if (read.nextPage === null) return transactions
    next = read.nextPage
  }
  throw new AppleApiError('malformed', 200)
}

/** The calls that look a transaction up, built over one transport with the settings that bound them. */
function lookups(
  call: AppleTransport,
  config: AppleClientConfig,
  identity: AppleKeyIdentity,
) {
  const ask = async (request: AppleRequest) => parsedAnswer(await call(request))
  const source = (host: AppleEnvironment): AppleAnswerSource => {
    if (host === 'Sandbox' && !config.acceptSandbox) throw new TypeError('The sandbox is off: APPLE_ACCEPT_SANDBOX')
    return { host, bundleId: identity.bundleId, appAppleId: config.appAppleId }
  }
  /**
   * Apple's rule when the environment is not known: production first, and the sandbox only when production answers
   * "transaction id not found", and only while the sandbox setting is on. Any other failure stops there, so an
   * outage never reads as "not a real purchase".
   */
  async function inEitherEnvironment<T>(
    options: AppleCallOptions | undefined,
    run: (from: AppleAnswerSource) => Promise<T>,
  ): Promise<T> {
    if (options?.environment) return run(source(options.environment))
    try {
      return await run(source('Production'))
    } catch (error) {
      if (!(error instanceof AppleApiError && error.kind === 'not_found') || !config.acceptSandbox) throw error
      return run(source('Sandbox'))
    }
  }
  return { ask, source, inEitherEnvironment }
}

/** The two calls that walk a history page by page. */
function histories(
  ask: (request: AppleRequest) => Promise<unknown>,
  source: (host: AppleEnvironment) => AppleAnswerSource,
  maxPages: number,
): Pick<AppleStoreApi, 'getTransactionHistory' | 'getNotificationHistory'> {
  return {
    async getTransactionHistory(
      query,
      options,
    ) {
      return transactionHistory(ask, query, source(options?.environment ?? 'Production'), maxPages)
    },
    async getNotificationHistory(
      query,
      options,
    ) {
      return notificationHistory(ask, query, source(options?.environment ?? 'Production'), maxPages)
    },
  }
}

/**
 * The real App Store Server API client. Refuses to build without a usable key, so a deployment without the settings
 * never gets a client that fails on every call. Each request carries a freshly signed token, and every answer is
 * checked against the host that gave it and this app before it is returned.
 */
export async function createAppleStoreClient(
  config: AppleClientConfig,
  deps: AppleClientDeps,
): Promise<AppleStoreApi> {
  const identity = identityOf(config)
  const key = await importApplePrivateKey(required(config.privateKey, 'a private key'))
  const call = appleTransport(key, identity, deps)
  const { ask, source, inEitherEnvironment } = lookups(call, config, identity)
  return {
    async getTransactionInfo(
      transactionId,
      options,
    ) {
      const path = `/inApps/v1/transactions/${checkTransactionId(transactionId)}`
      return inEitherEnvironment(options, async (from) =>
        transactionInfoFromAppleAnswer(
          await ask({ name: 'getTransactionInfo', environment: from.host, method: 'GET', path }),
          from,
        ),
      )
    },
    async getAllSubscriptionStatuses(
      transactionId,
      options,
    ) {
      const path = `/inApps/v1/subscriptions/${checkTransactionId(transactionId)}`
      return inEitherEnvironment(options, async (from) =>
        subscriptionStatusesFromAppleAnswer(
          await ask({ name: 'getAllSubscriptionStatuses', environment: from.host, method: 'GET', path }),
          from,
        ),
      )
    },
    ...histories(ask, source, deps.maxHistoryPages ?? APPLE_HISTORY_MAX_PAGES),
    async requestTestNotification(options) {
      const { host } = source(options?.environment ?? 'Production')
      const path = '/inApps/v1/notifications/test'
      return testNotificationTokenFromAppleAnswer(
        await ask({ name: 'requestTestNotification', environment: host, method: 'POST', path }),
      )
    },
    async setAppAccountToken(
      originalTransactionId,
      appAccountToken,
      env,
    ) {
      const path = `/inApps/v1/transactions/${checkTransactionId(originalTransactionId)}/appAccountToken`
      if (!isUuid(appAccountToken)) throw new TypeError('An app account token is a UUID')
      const { host } = source(env)
      await call({ name: 'setAppAccountToken', environment: host, method: 'PUT', path, body: { appAccountToken } })
    },
  }
}
