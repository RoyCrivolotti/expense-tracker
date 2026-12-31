import { reloadPage } from '#src/boot/pageReload.ts'
import { noteNobodyHere } from '#src/data/unusedDays.ts'
import { reloadWhenNothingOpen } from './updateReloadHold'

const onReturn = () => {
  if (document.visibilityState === 'visible') reloadPageWhenNothingOpen()
}

/**
 * The reload both update paths (the worker taking over, and Workbox's own) go through, so neither can skip a held form.
 *
 * It can come as the app is left, and a phone may suspend the page before the next one has loaded. A page that is still
 * here when it is looked at again asks again: its worker is already the new one, so nothing else would.
 */
export function reloadPageWhenNothingOpen(): void {
  reloadWhenNothingOpen(() => {
    document.addEventListener('visibilitychange', onReturn)
    noteNobodyHere()
    reloadPage()
  })
}
