/**
 * Why the server last ended this browser's session on purpose, for the line the sign-in screen shows: one word of the
 * server's (`code` on a `Keel-Session-Ended` answer), or `unsaid` when it gave none. Kept where every tab sees it, since
 * the tabs that close with the one that heard all show the screen. It names nobody, and goes once someone signs in.
 */
const KEY = 'keel:ended-why'

/** The word in a browser that keeps nothing, for as long as the page is open. */
let unkept: EndedWhy | null = null
/** Who in this tab shows the word: a `storage` event reaches every tab but the one that wrote. */
const listeners = new Set<() => void>()

export type EndedWhy = 'signed-out' | 'everywhere' | 'removed' | 'connected' | 'unsaid'

const WORDS: readonly string[] = ['signed-out', 'everywhere', 'removed', 'connected'] satisfies EndedWhy[]

/** The word as the server sent it; anything this page does not know reads as no word. */
export const whyOf = (code: unknown): EndedWhy =>
  typeof code === 'string' && WORDS.includes(code) ? (code as EndedWhy) : 'unsaid'

export function noteEndedWhy(code: unknown): void {
  const why = whyOf(code)
  try {
    localStorage.setItem(KEY, why)
    unkept = null
  } catch {
    unkept = why
  }
  listeners.forEach((listener) => listener())
}

export function endedWhy(): EndedWhy | null {
  try {
    const why = localStorage.getItem(KEY)
    return why !== null && (WORDS.includes(why) || why === 'unsaid') ? (why as EndedWhy) : unkept
  } catch {
    return unkept
  }
}

export function forgetEndedWhy(): void {
  unkept = null
  try {
    localStorage.removeItem(KEY)
  } catch {
    /* nothing kept, nothing to forget */
  }
}

/** Calls `listener` when this tab notes the word, or another notes or forgets it. Returns the call that stops it. */
export function onEndedWhyChange(listener: () => void): () => void {
  const heard = (event: StorageEvent) => {
    if (event.key === KEY || event.key === null) listener()
  }
  listeners.add(listener)
  window.addEventListener('storage', heard)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', heard)
  }
}
