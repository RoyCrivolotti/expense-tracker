import { loadPart } from '#src/boot/loadPart.ts'
import type { AccessStatusResponse } from '#src/data/accessApi.ts'
import { accountHere, noteAccountHere, settleSigningIn } from '#src/data/accountHere.ts'
import { forgetEndedWhy } from '#src/data/endedWhy.ts'
import { forgetLeaving, settleLeaving } from '#src/data/leaving.ts'
import { noteProviderOf } from '#src/data/lastProvider.ts'
import { countsDays, forgetDays, noteNamed } from '#src/data/unusedDays.ts'
import { lacksExpenseAccess } from '#src/hubNavItems.ts'
import { forgetEveryonesSettings } from '../hooks/accountOwner'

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

/** Kept while what `dropEverything` began is not done, so that the next start finishes what a closed tab could not. */
const UNFINISHED = 'keel:forgetting'

function noteUnfinished(unfinished: boolean): void {
  try {
    if (unfinished) localStorage.setItem(UNFINISHED, '1')
    else localStorage.removeItem(UNFINISHED)
  } catch {
    /* a browser that keeps nothing has nothing left for the next start */
  }
}

function forgetTheRest(): Promise<void> {
  return loadPart(() => import('./forgetPerson'))
    .then((person) => person.forgetPerson())
    .then(() => noteUnfinished(false))
    .catch(() => undefined)
}

/**
 * The server ended the session on purpose, here or from another device: nothing this browser keeps of anyone's stays.
 * Settles once the rest has gone too, or could not be removed. Never rejects.
 */
export function dropEverything(): Promise<void> {
  // Said first and at once: a tab that is slower, or a save that is on its way, finds that nothing is to be kept. The
  // settings go at once too, and the rest is noted as owed, since a tab can be closed before the rest has loaded.
  noteAccountHere('')
  forgetDays()
  forgetEveryonesSettings()
  noteUnfinished(true)
  forgetLeaving()
  return forgetTheRest()
}

/**
 * At the start of a page: what a tab closed in the middle of `dropEverything` left goes now. Only on a host of the app's
 * own sign-in, which `dropEverything` notes before it owes anything. At the old address nothing ends a session on
 * purpose, and every answer there removes that note, so a note found there was not left by the app and costs the owner
 * nothing. That is known offline too, where the server cannot be asked.
 */
export function finishDropping(): void {
  let unfinished = false
  try {
    unfinished = localStorage.getItem(UNFINISHED) !== null
  } catch {
    /* nothing kept, nothing owed */
  }
  if (unfinished && accountHere() !== null) void forgetTheRest()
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
  if (settleLeaving(status.via === 'session' ? status.account : null))
    void loadPart(() => import('#src/data/leftBeside.ts')).then(
      (beside) => beside.forgetLeft(),
      () => undefined,
    )
  forgetEndedWhy()
  if (status.via === 'session') noteProviderOf(status)
  const opens = mayOpen(status)
  if (!opens) dropSavedCopies()
  return opens
}
