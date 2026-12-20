import { within } from '#src/data/answerLimits.ts'
import { MAX_NAMED_PUSH_DEVICES, PUSH_DEVICE_ID } from '#src/domain/pushDeviceId.ts'
import { OWNER_KEYS } from '../hooks/accountOwner'

/** A sign-in waits no longer than this for the browser to say whether it holds a subscription. */
const HELD_MS = 1000

/**
 * Whether the browser is subscribed to anything. `forgetPerson` asks the same for itself: shared, it would be a file of
 * its own, and failing to load it would also keep a person who signed out from being forgotten, without a word.
 */
async function holdsSubscription(): Promise<boolean> {
  const workers = navigator.serviceWorker as ServiceWorkerContainer | undefined
  const registration = await workers?.getRegistration()
  // Absent too on an iPhone outside the Home Screen app.
  const manager = registration?.pushManager
  return ((await manager?.getSubscription()) ?? null) !== null
}

/**
 * The ids of the push devices this browser remembers as its own, for the sign-in it is finishing to take up. Safari
 * gives the app it adds to the Dock a copy of its cookies, so the cookie alone does not say which of the two is asking.
 *
 * Everyone's who used the browser, since nobody knows yet who is signing in, and after an answer that was lost not even
 * who did last: the server takes up only those of the person it signs in. Empty when the browser has none, and
 * undefined when it may hold one it does not remember: the server then goes by the cookie.
 */
export async function pushDevicesHere(): Promise<string[] | undefined> {
  try {
    const ids = Object.keys(localStorage)
      .filter((key) => key.startsWith(`${OWNER_KEYS.pushDevice}:`))
      .map((key) => localStorage.getItem(key) ?? '')
      .filter((id) => PUSH_DEVICE_ID.test(id))
    if (ids.length > 0) return ids.slice(0, MAX_NAMED_PUSH_DEVICES)
    const mayHold = await within(holdsSubscription(), HELD_MS, true)
    return mayHold ? undefined : []
  } catch {
    return undefined
  }
}
