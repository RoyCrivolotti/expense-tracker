import { reloadPage } from '#src/boot/pageReload.ts'
import { noteNobodyHere } from '#src/data/unusedDays.ts'
import { reloadWhenNothingOpen } from './updateReloadHold'

/** The reload both update paths (the worker taking over, and Workbox's own) go through, so neither can skip a held form. */
export function reloadPageWhenNothingOpen(): void {
  reloadWhenNothingOpen(() => {
    noteNobodyHere()
    reloadPage()
  })
}
