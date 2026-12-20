/**
 * Everything this browser keeps of anyone's, for a session that was ended on purpose: the saved copies, the number on the
 * Home Screen icon, the per-person settings and the browser's push subscription. A device someone was signed out of from another one must not go on
 * showing their figures. A chunk of its own, loaded when that happens, and it may take long enough to load that someone
 * has signed in from another tab: what is theirs stays, and their own start has removed every other copy.
 */
import { accountHere } from '#src/data/accountHere.ts'
import { forgetSavedCopies } from '#src/data/savedCopy.ts'
import { showOnAppBadge } from '../capture/useAppBadge'
import { forgetEveryonesSettings } from '../hooks/accountOwner'

/**
 * Ends what the browser is subscribed to. The server sends nothing to a device whose session is over, but Settings takes a
 * subscription the browser still holds for one to save (`usePushDevice`), and would turn notifications on for whoever
 * signs in here next without asking them.
 */
async function endPush(): Promise<void> {
  try {
    const workers = navigator.serviceWorker as ServiceWorkerContainer | undefined
    const registration = await workers?.getRegistration()
    const held = await registration?.pushManager.getSubscription()
    if (!accountHere()) await held?.unsubscribe()
  } catch {
    /* a browser that will not say, or not let go: there is no other way to reach it */
  }
}

export async function forgetPerson(): Promise<void> {
  const signedIn = accountHere()
  forgetEveryonesSettings(signedIn)
  if (signedIn) return
  await Promise.all([forgetSavedCopies(), showOnAppBadge(globalThis.navigator, 0), endPush()])
}
