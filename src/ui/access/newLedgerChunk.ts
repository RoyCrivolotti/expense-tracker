import { chunked } from '../components/chunked'
import { appFontSettled } from '../hooks/appFont'

/** A chunk of its own, which only somebody with no ledger yet ever loads. It waits for the app's font as the sign-in screen does. */
export const newLedgerScreen = chunked(
  async () => {
    const [screen] = await Promise.all([import('./NewLedgerScreen'), appFontSettled()])
    return screen
  },
  (m) => m.default,
)
