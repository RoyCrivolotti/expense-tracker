/**
 * The page's side of the one channel to the iPhone app (docs/SIGN-IN-IPHONE.md): a message handler named `keel` that the
 * app puts in the page, which answers each `{ op, … }` with a promise of `{ ok: true, … }` or `{ ok: false, error }`.
 * Whether the page is in the app is told by that handler alone, and never by what the browser says it is: a browser can
 * say anything, and only the app can open its sign-in sheet.
 */
import { within } from '#src/data/answerLimits.ts'

/** The version of the channel this page speaks, which `hello` answers. An app that says another is asked for nothing. */
const VERSION = 1

/** For the app to answer `hello`, which it does without waiting for anything. */
export const HELLO_MS = 1000

interface Handler {
  postMessage: (message: { op: string; [field: string]: unknown }) => Promise<unknown>
}

const handlerHere = (): Handler | undefined =>
  (window as { webkit?: { messageHandlers?: { keel?: Handler } } }).webkit?.messageHandlers?.keel

/** The page is in the iPhone app's web view, which may still be too old to answer (`appHere`). Known at once. */
export const inTheApp = (): boolean => handlerHere() !== undefined

/** What the app answered, or its word for why it did not do it, which is empty where there is no app or no answer. */
export async function askApp(
  op: string,
  fields: Record<string, unknown> = {},
): Promise<{ did: Record<string, unknown> } | { error: string }> {
  try {
    const answer = (await handlerHere()?.postMessage({ ...fields, op })) as Record<string, unknown> | null | undefined
    if (answer?.ok === true) return { did: answer }
    return { error: typeof answer?.error === 'string' ? answer.error : '' }
  } catch {
    return { error: '' }
  }
}

/** What the app answered, or null where there is no app, it refused, or it failed. */
async function ask(
  op: string,
  fields?: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  const answer = await askApp(op, fields)
  return 'did' in answer ? answer.did : null
}

/**
 * Whether this page is in the iPhone app, and whether the two can work together. Only a page with no handler is in a
 * browser. One whose `hello` fails, comes late or says another version is in the app all the same, where nothing that
 * a browser would do works: the app lets its web view go to no other site, and the page would wait there for ever.
 */
export async function appHere(): Promise<'none' | 'ready' | 'unusable'> {
  if (!handlerHere()) return 'none'
  const answer = await within(ask('hello'), HELLO_MS, null)
  return answer?.version === VERSION ? 'ready' : 'unusable'
}

/** How a trip to a provider ended in the app's sign-in sheet. */
export type SheetOutcome =
  | { outcome: 'returned'; handover: string }
  /** The person closed the sheet. */
  | { outcome: 'cancelled' }
  /** The server sent the person back without a hand-over; `why` is its word for it. */
  | { outcome: 'refused'; why: string }
  /** The sheet could not be opened, or the app does not know how. */
  | { outcome: 'failed' }

/**
 * Has the app open `authorizeUrl` in its sign-in sheet, and waits for the sheet to close, which is as long as the person
 * takes. The app sees the hand-over, which is no use without the secret the page keeps and never sends it.
 */
export async function signInThroughApp(authorizeUrl: string): Promise<SheetOutcome> {
  const answer = await ask('signIn', { authorizeUrl })
  const { outcome, handover, why } = answer ?? {}
  if (outcome === 'returned' && typeof handover === 'string') return { outcome, handover }
  if (outcome === 'cancelled') return { outcome }
  if (outcome === 'refused' && typeof why === 'string') return { outcome, why }
  return { outcome: 'failed' }
}
