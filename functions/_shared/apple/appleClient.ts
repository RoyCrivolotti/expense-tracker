import {
  asObject,
  environment,
  parseNotification,
  parseRenewal,
  parseTransaction,
  subscriptionStatus,
  text,
} from './applePayloads'
import { importApplePrivateKey } from './appleRequestToken'
import type { AppleKeyIdentity } from './appleRequestToken'
import { AppleApiError, isAppleTransactionId, isUuid } from './appleStoreApi'
import type {
  AppleCallOptions,
  AppleEnvironment,
  AppleLastTransaction,
  AppleNotificationHistory,
  AppleNotificationHistoryQuery,
  AppleNotificationRecord,
  AppleStoreApi,
  AppleSubscriptionStatuses,
} from './appleStoreApi'
import { appleTransport, jsonObject } from './appleTransport'
import type { AppleRequest, AppleTransport, AppleTransportDeps } from './appleTransport'

export { APPLE_HOSTS, TRANSACTION_ID_NOT_FOUND, APPLE_TIMEOUT_MS, consoleAppleLogger } from './appleTransport'
export type { AppleCallName, AppleLogLine, AppleLogger } from './appleTransport'

/** Apple pages its notification history 20 at a time; this many pages bounds one catch-up. */
export const APPLE_HISTORY_MAX_PAGES = 50

export interface AppleClientConfig extends AppleKeyIdentity {
  /** The In-App Purchase key's `.p8` contents (a Pages secret). */
  privateKey: string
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

function checkTransactionId(id: string): string {
  if (!isAppleTransactionId(id)) throw new TypeError('Not an Apple transaction id')
  return id
}

function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new AppleApiError('malformed', 200)
  return value
}

/**
 * Apple's rule when the environment is not known: production first, and the sandbox only when production answers
 * "transaction id not found". Any other failure stops there, so an outage never reads as "not a real purchase".
 */
async function inEitherEnvironment<T>(
  options: AppleCallOptions | undefined,
  run: (env: AppleEnvironment) => Promise<T>,
): Promise<T> {
  if (options?.environment) return run(options.environment)
  try {
    return await run('Production')
  } catch (error) {
    if (error instanceof AppleApiError && error.kind === 'not_found') return run('Sandbox')
    throw error
  }
}

async function answerOf(
  call: AppleTransport,
  request: AppleRequest,
): Promise<Record<string, unknown>> {
  return jsonObject(await call(request))
}

function lastTransaction(entry: unknown): AppleLastTransaction {
  const row = asObject(entry)
  return {
    originalTransactionId: text(row.originalTransactionId),
    status: subscriptionStatus(row.status),
    transaction: parseTransaction(row.signedTransactionInfo),
    renewal: parseRenewal(row.signedRenewalInfo),
  }
}

function statusesOf(answer: Record<string, unknown>): AppleSubscriptionStatuses {
  const appAppleId = answer.appAppleId
  return {
    environment: environment(answer.environment),
    bundleId: text(answer.bundleId),
    appAppleId: typeof appAppleId === 'number' && Number.isSafeInteger(appAppleId) ? appAppleId : null,
    groups: list(answer.data).map((item) => {
      const group = asObject(item)
      return {
        subscriptionGroupIdentifier: text(group.subscriptionGroupIdentifier),
        lastTransactions: list(group.lastTransactions).map(lastTransaction),
      }
    }),
  }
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
  call: AppleTransport,
  query: AppleNotificationHistoryQuery,
  env: AppleEnvironment,
  maxPages: number,
): Promise<AppleNotificationHistory> {
  const body = historyBody(query)
  const notifications: AppleNotificationRecord[] = []
  let next = ''
  for (let page = 0; page < maxPages; page += 1) {
    const path = `/inApps/v1/notifications/history${next && `?paginationToken=${encodeURIComponent(next)}`}`
    const answer = await answerOf(call, {
      name: 'getNotificationHistory',
      environment: env,
      method: 'POST',
      path,
      body,
    })
    for (const item of list(answer.notificationHistory)) {
      notifications.push(parseNotification(asObject(item).signedPayload))
    }
    if (answer.hasMore !== true) return { notifications, truncated: false }
    next = text(answer.paginationToken)
  }
  return { notifications, truncated: true }
}

/**
 * The real App Store Server API client. Refuses to build without a usable key, so a deployment without the settings
 * never gets a client that fails on every call. Each request carries a freshly signed token.
 */
export async function createAppleStoreClient(
  config: AppleClientConfig,
  deps: AppleClientDeps,
): Promise<AppleStoreApi> {
  const identity: AppleKeyIdentity = {
    keyId: required(config.keyId, 'a key id'),
    issuerId: required(config.issuerId, 'an issuer id'),
    bundleId: required(config.bundleId, 'a bundle id'),
  }
  const key = await importApplePrivateKey(required(config.privateKey, 'a private key'))
  const call = appleTransport(key, identity, deps)
  return {
    async getTransactionInfo(
      transactionId,
      options,
    ) {
      const path = `/inApps/v1/transactions/${checkTransactionId(transactionId)}`
      return inEitherEnvironment(options, async (env) => {
        const answer = await answerOf(call, { name: 'getTransactionInfo', environment: env, method: 'GET', path })
        return parseTransaction(answer.signedTransactionInfo)
      })
    },
    async getAllSubscriptionStatuses(
      transactionId,
      options,
    ) {
      const path = `/inApps/v1/subscriptions/${checkTransactionId(transactionId)}`
      return inEitherEnvironment(options, async (env) =>
        statusesOf(await answerOf(call, { name: 'getAllSubscriptionStatuses', environment: env, method: 'GET', path })),
      )
    },
    async getNotificationHistory(
      query,
      options,
    ) {
      const env = options?.environment ?? 'Production'
      return notificationHistory(call, query, env, deps.maxHistoryPages ?? APPLE_HISTORY_MAX_PAGES)
    },
    async requestTestNotification(options) {
      const env = options?.environment ?? 'Production'
      const path = '/inApps/v1/notifications/test'
      const answer = await answerOf(call, { name: 'requestTestNotification', environment: env, method: 'POST', path })
      return text(answer.testNotificationToken)
    },
    async setAppAccountToken(
      originalTransactionId,
      appAccountToken,
      env,
    ) {
      const path = `/inApps/v1/transactions/${checkTransactionId(originalTransactionId)}/appAccountToken`
      if (!isUuid(appAccountToken)) throw new TypeError('An app account token is a UUID')
      await call({ name: 'setAppAccountToken', environment: env, method: 'PUT', path, body: { appAccountToken } })
    },
  }
}
