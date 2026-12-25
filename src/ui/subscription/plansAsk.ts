/**
 * The way from anything that would change the ledger to the plans, for a person who may not write: the iPhone app's plans,
 * or in a browser where to buy them. The subscription's chunk answers it while it is there; anywhere else, the old address
 * included, nothing is asked and the answer is no.
 */

/**
 * Why the plans are asked for: something to open once she may write, a change already made that waits on it, or the plans
 * themselves, pressed for by name (Settings' See the plans), which open whatever she has.
 */
export type PlansFor = 'open' | 'change' | 'see'

type Asker = (wanted: PlansFor) => Promise<boolean>

let asker: Asker | null = null
/**
 * The plans were answered: she may write now. A save that makes several requests (an edit and its labels, an import in
 * parts) asked once, for its first, and the rest go through as one save, whatever the press or the screens say by then.
 */
let granted = false

/** Set by the subscription's chunk while it is mounted, and taken away with it. */
export function answerPlansWith(next: Asker | null): void {
  asker = next
  granted = false
}

/** What the server last said: the person may write, or not. Only a change of it is told, so a stale answer cannot. */
export function mayWriteNow(may: boolean): void {
  granted = may
}

/**
 * The button the person pressed last, which a sheet brought up by the press gives focus back to: a form's Save is
 * disabled while its save waits, so it has lost focus by the time the sheet is up, and the browser cannot say what it was.
 */
let lastButton: HTMLElement | null = null
if (typeof document !== 'undefined')
  document.addEventListener(
    'click',
    ({ target }) => {
      const button = target instanceof Element ? target.closest('button') : null
      lastButton = button instanceof HTMLElement ? button : null
    },
    true,
  )
export const lastPressed = (): HTMLElement | null => lastButton

/** Whether the person's press is still fresh, as the browser says. */
export const pressed = (): boolean =>
  (navigator as { userActivation?: { isActive?: boolean } }).userActivation?.isActive === true

/**
 * Brings the plans up, for a press of the person's: never for a change the app makes by itself, which has no press behind
 * it (`navigator.userActivation`). Resolves true once the server says she may write, and at once while it already has.
 */
export async function askForPlans(wanted: PlansFor): Promise<boolean> {
  if (granted && wanted !== 'see') return true
  if (!asker || !pressed()) return false
  const may = await asker(wanted)
  if (may) granted = true
  return may
}
