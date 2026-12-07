/**
 * A hold can last a long while, and the new worker has already cleared the old build's files, so a screen opened in that
 * time can fail to load its chunk. That is the one case where waiting is worse than reloading, so it reloads, once per
 * build: the flag carries the build id, so a chunk that still fails after the reload does not loop, while the next deploy
 * gets its own go. Vite raises `vite:preloadError` for a failed dynamic import; Safari's own wording is caught from the
 * unhandled rejection. `reload` is the held reload, so a form that is open is left alone until it closes.
 *
 * A page that is being left ends the requests it has not finished, and WebKit does so as soon as the navigation starts,
 * while the page still runs: an import cut off that way fails like a missing chunk. Reloading for it would take the
 * place of the navigation the person asked for (a press on Sign in would reload the app where it was) and spend the
 * build's one reload. So a failure that comes once the page has been told it is being left is not counted, until
 * something shows the page stayed after all: it is shown again from the back-forward cache, or the person uses it.
 *
 * Two things tell the page, and neither is enough alone. The Navigation API's `navigate` event, for a navigation to
 * another document that is not a download, is the only one Safari on an iPhone gives before it ends the requests: it
 * sends no `beforeunload` there. `beforeunload` is for a browser without that API.
 */
const FLAG = 'chunk-reload-build'
const STAYED = ['pageshow', 'pointerdown', 'keydown'] as const
const MESSAGE = /dynamically imported module|importing a module script failed|error loading dynamically imported/i

export function reloadOnChunkError(
  target: Pick<Window, 'addEventListener' | 'removeEventListener'>,
  storage: Pick<Storage, 'getItem' | 'setItem'> | undefined,
  buildId: string,
  reload: () => void,
  navigation?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>,
): () => void {
  let leaving = false
  const onLeave = () => {
    leaving = true
  }
  // The app's own moves between screens are navigations too, within the document, and end no request.
  const onNavigate = (event: Event) => {
    const { destination, downloadRequest } = event as Partial<NavigateEvent>
    if (destination?.sameDocument === false && downloadRequest == null) leaving = true
  }
  const onStay = () => {
    leaving = false
  }
  const fail = () => {
    if (leaving) return
    try {
      // No storage means no loop guard, so no reload.
      if (!storage || storage.getItem(FLAG) === buildId) return
      storage.setItem(FLAG, buildId)
    } catch {
      return
    }
    reload()
  }
  const onPreload = (event: Event) => {
    event.preventDefault()
    fail()
  }
  const onRejection = (event: Event) => {
    const reason = (event as PromiseRejectionEvent).reason as { message?: unknown } | undefined
    if (typeof reason?.message === 'string' && MESSAGE.test(reason.message)) fail()
  }
  target.addEventListener('vite:preloadError', onPreload)
  target.addEventListener('unhandledrejection', onRejection)
  target.addEventListener('beforeunload', onLeave)
  navigation?.addEventListener('navigate', onNavigate)
  for (const sign of STAYED) target.addEventListener(sign, onStay, { passive: true })
  return () => {
    target.removeEventListener('vite:preloadError', onPreload)
    target.removeEventListener('unhandledrejection', onRejection)
    target.removeEventListener('beforeunload', onLeave)
    navigation?.removeEventListener('navigate', onNavigate)
    for (const sign of STAYED) target.removeEventListener(sign, onStay)
  }
}
