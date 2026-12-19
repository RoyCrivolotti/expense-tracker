import { chunked } from '../components/chunked'
import { appFontSettled } from '../hooks/appFont'

/**
 * A chunk of its own: no start runs it but one that shows it, at a host of the app's own sign-in. It also waits a moment for
 * the app's font, since the screen keeps the font it opens in.
 */
export const signInScreen = chunked(
  async () => {
    const [screen] = await Promise.all([import('./SignInScreen'), appFontSettled()])
    return screen
  },
  (m) => m.default,
)
