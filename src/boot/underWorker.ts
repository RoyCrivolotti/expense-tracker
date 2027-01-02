import { GOING_MS } from './pageReload'

/** Marks a tab that has been loaded again for its worker, so it is never done twice, whatever came of it. */
const TRIED = 'keel:loaded-for-worker'

/** The longest a start waits for the browser to say whether there is a worker. It takes a few milliseconds. */
export const LOOK_MS = 1000

const within = <T>(
  answer: Promise<T>,
  ms: number,
): Promise<T | undefined> =>
  Promise.race([answer.catch(() => undefined), new Promise<undefined>((resolve) => setTimeout(resolve, ms, undefined))])

/** True once in a tab. A browser that cannot keep the mark could be reloaded for ever, so there it is never true. */
function firstTry(): boolean {
  try {
    if (sessionStorage.getItem(TRIED) !== null) return false
    sessionStorage.setItem(TRIED, '1')
    return true
  } catch {
    return false
  }
}

/**
 * Starts the app, on a page that its service worker answers for.
 *
 * A worker takes the pages that are open as it becomes active. It misses one that is still on its way then, as the page
 * a first sign-in comes back to can be, and Safari does not let it take that page later either. Such a page works until
 * the network goes, and then every part it has not loaded yet is missing. Loading it again is an ordinary opening of
 * the app under that worker, so it cannot mix two versions. It is done before `start`, which is what reads the address:
 * a sign-in's hand-over is still there, unused, for the page that is loaded.
 *
 * A page that has its worker starts at once, and so does one with no worker to have: a first visit, whose worker takes
 * it as it arrives, or a browser without them.
 */
export function startUnderWorker(
  container: ServiceWorkerContainer | undefined,
  start: () => void,
  reload: () => void = () => window.location.reload(),
): void {
  if (!container || container.controller) {
    start()
    return
  }
  void within(container.getRegistration(), LOOK_MS).then((registration) => {
    const missed = Boolean(registration?.active) && !container.controller
    if (!missed || !navigator.onLine || !firstTry()) {
      start()
      return
    }
    reload()
    // The page that was asked for has not come, and nothing of this one has started.
    setTimeout(() => {
      window.stop()
      start()
    }, GOING_MS)
  })
}
