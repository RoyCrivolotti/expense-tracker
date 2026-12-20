import { chunked } from '../components/chunked'
import { appFontSettled } from '../hooks/appFont'

/**
 * A chunk of its own, with the sign-in screen's parts. A host of the app's own sign-in fetches it once the app is open
 * (`ExpensesAppReady`), and nothing at the old address asks for it.
 */
export const signInAgainSheet = chunked(
  async () => {
    const [found] = await Promise.all([import('./SignInAgainSheet'), appFontSettled()])
    return found
  },
  (found) => found.SignInAgainSheet,
)
