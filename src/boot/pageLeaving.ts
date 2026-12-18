/**
 * Whether the page has been told it is being left. Leaving ends the requests it has not finished, and WebKit does so as
 * soon as the navigation starts, while the page still runs: an import cut off that way fails like a missing file.
 * Reloading for it would take the place of the navigation the person asked for (a press on Sign in would reload the app
 * where it was) and spend the one automatic reload. It counts as left until something shows it stayed after all: it is
 * shown again from the back-forward cache, or the person uses it.
 *
 * Two things tell the page, and neither is enough alone. The Navigation API's `navigate` event, for a navigation to
 * another document that is not a download, is the only one Safari on an iPhone gives before it ends the requests: it
 * sends no `beforeunload` there. `beforeunload` is for a browser without that API.
 */
const STAYED = ['pageshow', 'pointerdown', 'keydown'] as const

let leaving = false

export const isPageLeaving = (): boolean => leaving

/** Listens from now on. Returns a function that stops. */
export function watchPageLeaving(
  target: Pick<Window, 'addEventListener' | 'removeEventListener'>,
  // Not there in every browser the app runs in, whatever its type says.
  navigation?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>,
): () => void {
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
  target.addEventListener('beforeunload', onLeave)
  navigation?.addEventListener('navigate', onNavigate)
  for (const sign of STAYED) target.addEventListener(sign, onStay, { passive: true })
  return () => {
    leaving = false
    target.removeEventListener('beforeunload', onLeave)
    navigation?.removeEventListener('navigate', onNavigate)
    for (const sign of STAYED) target.removeEventListener(sign, onStay)
  }
}
