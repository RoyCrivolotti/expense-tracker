import { loadPart } from '#src/boot/loadPart.ts'
import type { AccessStatusResponse } from '#src/data/accessApi.ts'
import { noteAccountHere, settleSigningIn } from '#src/data/accountHere.ts'
import { forgetEndedWhy } from '#src/data/endedWhy.ts'
import { noteProviderOf } from '#src/data/lastProvider.ts'
import { countsDays, forgetDays, noteNamed } from '#src/data/unusedDays.ts'
import { lacksExpenseAccess } from '#src/hubNavItems.ts'

/** The server said the person may not read what this device kept (not allowed, or not into Expenses), so none of it stays for the next time the network is out. */
export function dropSavedCopies(): void {
  void loadPart(() => import('#src/data/savedCopy.ts')).then(
    (copy) => copy.forgetSavedCopies(),
    () => undefined,
  )
}

/** A computer went unused for 7 days and the server says that the session is over: the copy that was hidden goes. */
export function dropUnusedCopy(): void {
  void loadPart(() => import('#src/data/savedCopy.ts')).then(
    (copy) => copy.forgetUnusedCopy(),
    () => undefined,
  )
}

/** The server ended the session on purpose, here or from another device: nothing this browser keeps of anyone's stays. */
export function dropEverything(): void {
  // Said first and at once: a tab that is slower, or a save that is on its way, finds that nothing is to be kept.
  noteAccountHere('')
  forgetDays()
  void loadPart(() => import('./forgetPerson')).then(
    (person) => person.forgetPerson(),
    () => undefined,
  )
}

const mayOpen = (access: AccessStatusResponse): boolean =>
  access.status === 'allowed' && !access.isNew && !lacksExpenseAccess(access)

/**
 * What the server's word on the person means for what this browser keeps, before anything of it is shown. True when they
 * may open the app. Asked with nobody there (`unattended`) it is no use of the app, and days that are counted run on.
 */
export function heard(
  status: AccessStatusResponse,
  unattended: boolean,
): boolean {
  noteAccountHere(status.via === 'session' ? status.account : null)
  if (status.via === 'session' && !(unattended && countsDays(status.account)))
    noteNamed(status.account, status.idleDays)
  settleSigningIn(true)
  forgetEndedWhy()
  if (status.via === 'session') noteProviderOf(status)
  const opens = mayOpen(status)
  if (!opens) dropSavedCopies()
  return opens
}
