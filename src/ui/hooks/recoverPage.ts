import { isPageLeaving } from '#src/boot/pageLeaving.ts'
import { GOING_MS, reloadOnce } from '#src/boot/pageReload.ts'
import { isReloadHeld } from './updateReloadHold'

/**
 * A part the person is waiting for did not load, and a second ask did not get it. Settles only if they have to be told.
 * The page first tries to help itself with its one automatic reload (`reloadOnce`), unless something is open or being
 * typed, which a reload would throw away. Only a production build reloads: a dev server's errors are for reading.
 */
export async function recoverPage(
  { production, build } = { production: import.meta.env.PROD, build: import.meta.env.VITE_BUILD_ID ?? 'unknown' },
): Promise<void> {
  const going = isPageLeaving() || (production && (await reloadOnce(build, isReloadHeld)))
  // If the page is still here after this, it stayed, and the failure is told after all.
  if (going) await new Promise((resolve) => setTimeout(resolve, GOING_MS))
}
