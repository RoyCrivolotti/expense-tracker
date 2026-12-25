import { useEffect, useState } from 'react'
import type { Session } from '../access/sessionContext'
import { useConnectivityState } from '../hooks/useConnectivityState'
import { standingOf, type Standing } from './standing'
import type { Place } from './subscriptionWords'

/**
 * The provider of the sign-in Apple's reviewer uses (`functions/_shared/auth/reviewSignIn.ts`): the daily removal never
 * touches that account.
 */
const REVIEW_PROVIDER = 'review'

/**
 * How long a refused write may go unexplained: the server is asked again why at once, and its answer mostly comes well
 * within this. Past it, the page says it cannot check rather than nothing.
 */
export const UNEXPLAINED_MS = 1500

/** True once `flag` has held for `ms`; false at once when it stops. */
function useHeld(
  flag: boolean,
  ms: number,
): boolean {
  const [held, setHeld] = useState(false)
  useEffect(() => {
    if (!flag) return
    const timer = setTimeout(() => setHeld(true), ms)
    return () => {
      clearTimeout(timer)
      setHeld(false)
    }
  }, [flag, ms])
  return flag && held
}

/** The sign-in the account was made with. */
export const firstSignIn = (session: Session) =>
  session.signIns?.find((signIn) => signIn.first) ?? session.signIns?.[0] ?? null

/** The sign-in to use in the app, for the words: the one the account was made with, and the other one it has, if any. */
export function signInOf(session: Session): Place['first'] {
  const first = firstSignIn(session)
  if (!first) return null
  const other = session.signIns?.find((signIn) => signIn.provider !== first.provider)
  return { provider: first.provider, email: first.email, ...(other ? { also: other.provider } : {}) }
}

/**
 * Where the subscription stands, for the words. A removal day is named only while the daily removal is switched on, and
 * never to the reviewer. A write refused (402) while the last answer still said the person may write, with no new answer
 * since (it failed, or has not come), is a state Keel cannot explain: it says so, with Try again, rather than nothing.
 */
export function useStanding(
  session: Session,
  now: number,
): Standing {
  const { barred } = useConnectivityState()
  const unexplained = useHeld(barred && session.entitlement?.entitled === true, UNEXPLAINED_MS)
  const removable = session.entitlement?.removalOn === true && firstSignIn(session)?.provider !== REVIEW_PROVIDER
  return standingOf(unexplained ? undefined : session.entitlement, now, removable)
}
