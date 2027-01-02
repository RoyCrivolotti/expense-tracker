/**
 * Deleting one's own account (docs/SIGN-IN-CHANGES.md, "Deleting one's own account"). The deletion and the check after a
 * lost answer go straight to `fetch`: through `send`, the answer that the account is gone would close the app before the
 * screen that says so is up, and that answer is this page's to give.
 */
import { ACCESS_ANSWER_MS, SIGN_IN_ANSWER_MS, within } from './answerLimits'
import { req } from './apiClient'
import { type EndedWhy, whyOf } from './endedWhy'

/** What deleting would not stop, and only the person can. */
export interface LeftToThem {
  renewing: { productId: string; renewsAt: string | null; status: number }[]
  /** A Shortcut on their phone may go on sending to Keel. */
  captureKey: boolean
}

/** What came of the deletion. */
export type Deleted =
  | ({ outcome: 'deleted'; photosLeft: number | null; appleTold: boolean } & LeftToThem)
  /** They are gone, by this or an earlier try whose answer was lost: what it left is not known. */
  | { outcome: 'gone' }
  /** The session ended meanwhile, `why` being the server's word if it has one: nothing was deleted by this. */
  | { outcome: 'signed-out'; why: EndedWhy }
  /** Refused with a reason: nothing was deleted. */
  | { outcome: 'refused'; code: string }
  /** No answer, or one that says nothing of what happened. */
  | { outcome: 'unknown' }

/** Null when the server did not answer in time, or not as it should. */
export function fetchLeftToThem(): Promise<LeftToThem | null> {
  return within(
    req<LeftToThem>('/api/account').then(
      (left) => (Array.isArray(left.renewing) ? left : null),
      () => null,
    ),
    ACCESS_ANSWER_MS,
    null,
  )
}

/** One request at most for `SIGN_IN_ANSWER_MS`, ended then: an answer after it is not looked at. */
async function asked<T>(
  path: string,
  init: RequestInit,
  read: (res: Response) => Promise<T>,
  lost: T,
): Promise<T> {
  const waiting = new AbortController()
  const answer = await within(
    fetch(path, { credentials: 'same-origin', ...init, signal: waiting.signal }).then(read, () => lost),
    SIGN_IN_ANSWER_MS,
    lost,
  )
  waiting.abort()
  return answer
}

const codeOf = async (res: Response): Promise<unknown> =>
  ((await res.json().catch(() => null)) as { code?: unknown } | null)?.code

/** The server's word that this session's person has been deleted. */
const isGone = async (res: Response): Promise<boolean> => res.status === 401 && (await codeOf(res)) === 'removed'

/**
 * Sends the deletion, with no body: the session and its proof are all it takes. The browser finishes it when the tab is
 * closed on it.
 */
export function deleteAccount(): Promise<Deleted> {
  return asked<Deleted>(
    '/api/account',
    { method: 'DELETE', keepalive: true, headers: { accept: 'application/json' } },
    async (res) => {
      if (res.ok) {
        const sent = (await res.json().catch(() => null)) as Partial<Extract<Deleted, { outcome: 'deleted' }>> | null
        return {
          outcome: 'deleted',
          renewing: Array.isArray(sent?.renewing) ? sent.renewing : [],
          captureKey: sent?.captureKey === true,
          photosLeft: typeof sent?.photosLeft === 'number' ? sent.photosLeft : null,
          appleTold: sent?.appleTold !== false,
        }
      }
      if (await isGone(res.clone())) return { outcome: 'gone' }
      const code = await codeOf(res)
      if (res.status === 401) return { outcome: 'signed-out', why: whyOf(code) }
      return typeof code === 'string' ? { outcome: 'refused', code } : { outcome: 'unknown' }
    },
    { outcome: 'unknown' },
  )
}

/**
 * After an answer that said nothing: whether the person is gone, still there, or the server cannot be asked. Gone too when
 * there is no session any more: it was live a moment ago, and the lost answer of a deletion took its cookie.
 */
export function checkDeleted(): Promise<'gone' | 'there' | 'unknown'> {
  return asked<'gone' | 'there' | 'unknown'>(
    '/api/access/status',
    { cache: 'no-store', headers: { accept: 'application/json' } },
    async (res) => {
      if (res.ok) return 'there'
      return res.headers.get('www-authenticate') === 'Keel-Session' || (await isGone(res)) ? 'gone' : 'unknown'
    },
    'unknown',
  )
}
