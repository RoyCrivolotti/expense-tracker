import { loadPart } from '#src/boot/loadPart.ts'
import type { AccessStatusResponse } from '#src/data/accessApi.ts'
import { noteAccountHere, settleSigningIn } from '#src/data/accountHere.ts'
import { forgetEndedWhy } from '#src/data/endedWhy.ts'
import { lacksExpenseAccess } from '#src/hubNavItems.ts'

/** The server said the person may not read what this device kept (not allowed, or not into Expenses), so none of it stays for the next time the network is out. */
export function dropSavedCopies(): void {
  void loadPart(() => import('#src/data/savedCopy.ts')).then(
    (copy) => copy.forgetSavedCopies(),
    () => undefined,
  )
}

/** The server ended the session on purpose, here or from another device: nothing this browser keeps of anyone's stays. */
export function dropEverything(): void {
  // Said first and at once: a tab that is slower, or a save that is on its way, finds that nothing is to be kept.
  noteAccountHere('')
  void loadPart(() => import('./forgetPerson')).then(
    (person) => person.forgetPerson(),
    () => undefined,
  )
}

const mayOpen = (access: AccessStatusResponse): boolean => access.status === 'allowed' && !lacksExpenseAccess(access)

/**
 * What the server's word on the person means for what this browser keeps, before anything of it is shown. True when they
 * may open the app.
 */
export function heard(status: AccessStatusResponse): boolean {
  noteAccountHere(status.via === 'session' ? status.account : null)
  settleSigningIn(true)
  forgetEndedWhy()
  const opens = mayOpen(status)
  if (!opens) dropSavedCopies()
  return opens
}
