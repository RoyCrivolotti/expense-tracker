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
 * Ends what the browser is subscribed to. The server forgets its row for the device when it ends a session for the asking,
 * but it cannot be asked by one that had already run out, and would go on sending that person's payments here.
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

/**
 * Only where a session of the app's own sign-in was ended, which notes that nobody is signed in before anything is owed.
 * With no note at all this is the old address, where nothing ends a session on purpose, and the owner's things stay.
 */
export async function forgetPerson(): Promise<void> {
  const signedIn = accountHere()
  if (signedIn === null) return
  forgetEveryonesSettings(signedIn)
  if (signedIn) return
  await Promise.all([forgetSavedCopies(), showOnAppBadge(globalThis.navigator, 0), endPush()])
}
