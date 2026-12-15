/**
 * Everything this browser keeps of anyone's, for a session that was ended on purpose: the saved copies, the number on the
 * Home Screen icon and the per-person settings. A device someone was signed out of from another one must not go on
 * showing their figures. A chunk of its own, loaded when that happens, and it may take long enough to load that someone
 * has signed in from another tab: what is theirs stays, and their own start has removed every other copy.
 */
import { accountHere } from '#src/data/accountHere.ts'
import { forgetSavedCopies } from '#src/data/savedCopy.ts'
import { showOnAppBadge } from '../capture/useAppBadge'
import { forgetEveryonesSettings } from '../hooks/accountOwner'

export async function forgetPerson(): Promise<void> {
  const signedIn = accountHere()
  forgetEveryonesSettings(signedIn)
  if (signedIn) return
  await Promise.all([forgetSavedCopies(), showOnAppBadge(globalThis.navigator, 0)])
}
