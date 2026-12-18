import { type MouseEvent, useState } from 'react'
import { reloadPage, reloadWouldHelp } from '#src/boot/pageReload.ts'
import { useGuardLeave } from '../nav/leaveGuardContext'
import { isAnythingOpen, openNow } from './updateReloadHold'

type Press = Pick<MouseEvent<HTMLElement>, 'currentTarget'>

/** What the button of something that did not load does. `busy` while a press is being answered. */
export interface Retry {
  press: (event: Press) => void
  busy: boolean
}

/**
 * What a press on the button of a message leaves behind knowingly: when the message is a sheet, the sheets it lies on.
 * A form drawn in the page beside a message is not that.
 */
export const leftByPress = ({ currentTarget }: Press): ReadonlySet<object> =>
  currentTarget.closest('[role=dialog]') ? openNow() : new Set()

/**
 * Reloads because the person asked, when that can help (`reloadWouldHelp`); otherwise the page stays as it is. Edits in
 * Goals are asked about first, as they are before any other way out. The answers can take many seconds, and the app can
 * be used meanwhile: if something has been opened since the press, or the person has left what they pressed (`wanted`),
 * nothing is reloaded, and the message is there to be pressed again.
 */
export async function reloadForPerson(
  guardLeave: (go: () => void) => void,
  left: ReadonlySet<object>,
  wanted: () => boolean = () => true,
): Promise<void> {
  if ((await reloadWouldHelp()) && wanted() && !isAnythingOpen(left)) guardLeave(reloadPage)
}

/** A button that reloads. */
export function useReload(): Retry {
  const guardLeave = useGuardLeave()
  const [busy, setBusy] = useState(false)
  const press = (event: Press) => {
    if (busy) return
    setBusy(true)
    void reloadForPerson(guardLeave, leftByPress(event)).finally(() => setBusy(false))
  }
  return { press, busy }
}
