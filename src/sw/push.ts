/**
 * What the service worker does with a push and with a tap on the notification it showed. Pure: the worker's own
 * objects (the registration, the clients list, the badge) are passed in, so every path runs under vitest.
 *
 * A notification is shown for every push, whatever it holds: Apple revokes the permission of a web app that receives
 * a push and shows nothing (docs/PUSH.md).
 */

import { isRecord, parsePayload } from './pushPayload'
import { notificationOf } from './pushWords'

export { parsePayload } from './pushPayload'
export type { PaymentFacts, PaymentPayload, PushPayload, SummaryPayload } from './pushPayload'
export { moneyText, notificationOf } from './pushWords'
export type { Shown } from './pushWords'

/** The device's badge setter, where it has one: a worker's `navigator` in a browser that supports the Badging API. */
export function badgeOf(nav: unknown): ((count: number) => Promise<void>) | null {
  const setter = isRecord(nav) ? nav.setAppBadge : undefined
  return typeof setter === 'function'
    ? (count) => Promise.resolve((setter as (n: number) => unknown).call(nav, count)).then(() => undefined)
    : null
}

export interface ShowsNotifications {
  showNotification(
    title: string,
    options?: NotificationOptions,
  ): Promise<void>
}

/** What the worker tells an open window when a push arrived, so the window can read the list again (docs/PUSH.md). */
export const REVIEW_CHANGED = 'review-changed'

export interface MessagesWindows {
  matchAll(options: {
    type: 'window'
    includeUncontrolled: boolean
  }): Promise<readonly { postMessage(message: unknown): void }[]>
}

/** Tells every open window of the app that a payment to review may have arrived. Never fails the push. */
export async function tellWindows(clients: MessagesWindows): Promise<void> {
  try {
    const windows = await clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const w of windows) w.postMessage({ type: REVIEW_CHANGED })
  } catch {
    /* The notification is what matters; a window that cannot be reached reads the list when it returns. */
  }
}

/**
 * Shows the notification, puts the open count on the app icon where the device has a badge, then tells open windows.
 * The windows come last, so a slow `clients.matchAll()` never delays what the lock screen and the icon say.
 */
export async function showPush(
  text: string | null,
  registration: ShowsNotifications,
  badge: ((count: number) => Promise<void>) | null,
  locale: string,
  clients?: MessagesWindows,
): Promise<void> {
  const payload = parsePayload(text)
  const { title, options } = notificationOf(payload, locale)
  await registration.showNotification(title, options)
  if (badge && payload?.open !== undefined) await badge(payload.open).catch(() => undefined)
  if (clients) await tellWindows(clients)
}

/** Where a tap lands: the notification's URL inside the app, else the app itself. Another origin is never opened. */
export function landingUrl(
  data: unknown,
  scope: string,
): string {
  const url = isRecord(data) && typeof data.url === 'string' ? data.url : '/'
  try {
    const resolved = new URL(url, scope)
    return resolved.origin === new URL(scope).origin ? resolved.href : scope
  } catch {
    return scope
  }
}

export interface WindowLike {
  url: string
  focus(): Promise<unknown>
  navigate(url: string): Promise<unknown>
}

export interface ClientsLike {
  matchAll(options: { type: 'window'; includeUncontrolled: boolean }): Promise<readonly WindowLike[]>
  openWindow(url: string): Promise<unknown>
}

/** An open window of the app is brought forward and sent to the payment; with none, one is opened. */
export async function openReview(
  url: string,
  clients: ClientsLike,
): Promise<void> {
  const origin = new URL(url).origin
  const windows = await clients.matchAll({ type: 'window', includeUncontrolled: true })
  const open = windows.find((w) => new URL(w.url).origin === origin)
  if (!open) {
    await clients.openWindow(url)
    return
  }
  await open.focus().catch(() => undefined)
  try {
    await open.navigate(url)
  } catch {
    await clients.openWindow(url)
  }
}
