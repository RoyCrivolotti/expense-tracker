import { isReloadHeld } from './updateReloadHold'

/**
 * The least time between two looks. Going to the bank's app and back while adding payments takes less, and asks nothing;
 * anyone who comes back after longer has the version that is out. A look that finds nothing new is one small request.
 */
export const LOOK_GAP_MS = 5 * 60_000

/**
 * Asks the browser for a new version when the app is looked at again. By itself a browser looks only when a page is
 * loaded, and an app on the Home Screen is suspended and brought back as it was, so without this it stays on the version
 * it was opened with until it is closed. A new worker takes over by itself, and the page then reloads as after any
 * update (`reloadWhenWorkerReplaced`).
 *
 * It does not look while something is open that a reload would wait for. The new worker removes the old version's files
 * as it takes over, and a form that is still open may need one it has not loaded yet. The next return looks instead. After
 * a look that failed, so does the network coming back, which on a phone can be a moment after the return.
 */
export function lookForNewVersion(container: ServiceWorkerContainer | undefined): () => void {
  // Loading the page was a look.
  let last = Date.now()
  const look = () => {
    const now = Date.now()
    if (document.visibilityState !== 'visible' || now - last < LOOK_GAP_MS || isReloadHeld()) return
    last = now
    container
      ?.getRegistration()
      .then((registration) => registration?.update())
      .catch(() => (last = 0))
  }
  document.addEventListener('visibilitychange', look)
  // A page put back from the back-forward cache.
  window.addEventListener('pageshow', look)
  window.addEventListener('online', look)
  return () => {
    document.removeEventListener('visibilitychange', look)
    window.removeEventListener('pageshow', look)
    window.removeEventListener('online', look)
  }
}
