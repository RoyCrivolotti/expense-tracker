import { useEffect } from 'react'
import { accountHere } from '#src/data/accountHere.ts'
import { isUnused, isUseDue, lastUse, untilSurelyUnused } from '#src/data/unusedDays.ts'
import { isReloadHeld } from '../hooks/updateReloadHold'

/** A timer stands still while a computer sleeps, so one that wakes with the app on its screen is looked at this soon. */
const LOOK_AGAIN_MS = 60_000
/** At most this often for what a person does: a server that does not answer is not asked with every press. */
const ASK_AGAIN_MS = 30_000
/** And this often with nobody there, when the session turns out to be live still: the clocks need not agree. */
const ASK_UNATTENDED_MS = 10 * 60_000

const DOINGS = ['pointerdown', 'keydown', 'focus'] as const

/**
 * Asks at most every `ms` about one and the same thing, by the page's own running time, which a clock that is moved does
 * not change. That stands still while a computer sleeps, so a later last use, or 7 days since it, is another thing.
 */
function askingApart(
  ask: () => void,
  ms: number,
): (about: string) => void {
  let last: { about: string; at: number } | null = null
  return (about) => {
    const at = performance.now()
    if (last?.about === about && at - last.at < ms) return
    last = { about, at }
    ask()
  }
}

/**
 * Keeps the 7 days of a computer (`unusedDays.ts`) for an app that is open for `account`. While somebody uses it the
 * server is asked again about once an hour, which is a use for both. Once they have passed the app goes from the screen
 * as soon as it is looked at or touched, and opens again only if the server says so. Nothing happens on a phone, whose
 * days are not counted, or at the old address.
 *
 * With nobody there the server is asked once its own limit should have passed too, in a way that is no use
 * (`askUnattended`). Only its word that the session is live leaves the app open then, and it is asked again later.
 *
 * With something open that can hold typing the server is asked first, and what is open stays until it has answered or had
 * its time (`useAccessAnswer`): if it was only the clock that moved, nothing is lost. A copy has nothing typed on it.
 *
 * `counts` is false while the server says that the session is over, where reading the copy is no use of it.
 */
export function useDaysOfUse({
  account,
  onCopy,
  counts,
  askBehind,
  askUnattended,
  startOver,
}: {
  account: string | null
  /** The app is open on a saved copy. */
  onCopy: boolean
  counts: boolean
  askBehind: () => void
  /** Asks in a way that is no use of the app. */
  askUnattended: (onCopy: boolean) => void
  startOver: () => void
}): void {
  useEffect(() => {
    if (account === null || accountHere() === null) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const ask = askingApart(askBehind, ASK_AGAIN_MS)
    const askNobodyThere = askingApart(() => askUnattended(onCopy), ASK_UNATTENDED_MS)
    const over = () => (!onCopy && isReloadHeld() ? ask(`over ${lastUse(account)}`) : startOver())
    const look = () => {
      clearTimeout(timer)
      const left = untilSurelyUnused(account)
      if (left === null) return
      timer = setTimeout(look, Math.min(left || LOOK_AGAIN_MS, LOOK_AGAIN_MS))
      if (left === 0) askNobodyThere(`${lastUse(account)}`)
    }
    const used = () => {
      if (document.visibilityState !== 'visible') return
      if (isUnused(account)) return over()
      if (counts && isUseDue(account)) ask(`use ${lastUse(account)}`)
    }
    look()
    document.addEventListener('visibilitychange', used)
    for (const doing of DOINGS) window.addEventListener(doing, used, { capture: true, passive: true })
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', used)
      for (const doing of DOINGS) window.removeEventListener(doing, used, { capture: true })
    }
  }, [account, onCopy, counts, askBehind, askUnattended, startOver])
}
