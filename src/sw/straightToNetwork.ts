/** The part of a worker's install event that takes routes, which TypeScript does not know yet. An older browser has none. */
interface RoutedInstall {
  waitUntil: (promise: Promise<unknown>) => void
  addRoutes?: (route: {
    condition: { urlPattern: { pathname: string }; requestMethod: string }
    source: 'network'
  }) => Promise<unknown>
}

/**
 * Has the browser send what the app saves to the server without asking the worker, which only ever left it alone.
 *
 * Asking is what loses a save. Two decisions on the To review card can wait out their Undo when the page is reloaded or
 * left, and are sent as it goes, in requests the browser is to finish after the page (`reqKept`). In Chrome a request
 * of a page that has a worker is first handed to the worker, by the page: when the worker is asleep or takes a moment,
 * the page is gone before it is handed back, and the request with it. Safari was not seen to lose one, and takes the
 * route too.
 *
 * A browser without such routes installs the worker as it did. So does one that refuses this one: a worker that fails to
 * install would leave the app without its offline start.
 */
export function sendSavesStraight(install: RoutedInstall): void {
  if (typeof install.addRoutes !== 'function') return
  const route = {
    condition: { urlPattern: { pathname: '/api/*' }, requestMethod: 'POST' },
    source: 'network',
  } as const
  install.waitUntil(install.addRoutes(route).catch(() => undefined))
}
