import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchAccessStatus } from '#src/data/accessApi.ts'
import { ApiError, isSignInWanted } from '#src/data/apiClient.ts'
import { inTheApp } from '#src/native/keelChannel.ts'
import { subscribe } from '#src/native/purchase.ts'
import { manageInApp } from '#src/native/storeOps.ts'
import type { Session } from '../access/sessionContext'
import type { Act } from './subscriptionWords'

/** Apple's own page of a person's subscriptions, as Settings opens it (`useManage`, which a chunk of Settings keeps). */
export const APPLE_SUBSCRIPTIONS = 'https://apps.apple.com/account/subscriptions'

/**
 * What [I've subscribed] found: nothing yet, an answer that was no answer, or none at all. Null before it is pressed, and
 * while it asks.
 */
export type Looked = 'nothing' | 'unanswered' | 'unreachable' | null

export interface Acts {
  /** Does what a button says. `subscribe` in a browser opens the sheet that says where to buy. */
  run: (act: Act) => void
  /** The sheet that says where to buy, in a browser. */
  sheet: boolean
  closeSheet: () => void
  looked: Looked
}

/** Asks again when the page is looked at after Apple's page in another tab, where the person may have changed something. */
function useAskOnReturn(ask: () => void): () => void {
  const away = useRef(false)
  useEffect(() => {
    const seen = () => {
      if (document.visibilityState !== 'visible' || !away.current) return
      away.current = false
      ask()
    }
    document.addEventListener('visibilitychange', seen)
    return () => document.removeEventListener('visibilitychange', seen)
  }, [ask])
  return useCallback(() => {
    away.current = true
  }, [])
}

/**
 * What the subscription's buttons do. Only the server says whether the person may write: after Apple's screens, and after
 * [I've subscribed], it is asked again, and nothing here decides anything from what the app or the page saw.
 */
export function useSubscriptionActs(
  session: Session,
  openExport: () => void,
): Acts {
  const { ask } = session
  const [sheet, setSheet] = useState(false)
  const [looked, setLooked] = useState<Looked>(null)
  const goneToApple = useAskOnReturn(ask)

  // One question at a time: a second press while the first is out would only ask the same again.
  const looking = useRef(false)
  const lookAgain = useCallback(async () => {
    if (looking.current) return
    looking.current = true
    setLooked(null)
    try {
      const status = await fetchAccessStatus()
      if (status.mayWrite) {
        setSheet(false)
        ask()
      } else setLooked('nothing')
    } catch (error) {
      // Keel answered and would not say: not the network's fault.
      setLooked(error instanceof ApiError || isSignInWanted(error) ? 'unanswered' : 'unreachable')
    } finally {
      looking.current = false
    }
  }, [ask])

  const run = (act: Act) => {
    switch (act) {
      case 'subscribe':
      case 'see-plans':
        if (inTheApp()) void subscribe().then(ask, ask)
        else setSheet(true)
        return
      case 'subscribed':
        void lookAgain()
        return
      case 'manage':
        // Opened in the press itself: a browser lets a new tab open only then.
        if (inTheApp()) void manageInApp().then(ask, ask)
        else {
          goneToApple()
          window.open(APPLE_SUBSCRIPTIONS, '_blank', 'noopener')
        }
        return
      case 'try-again':
        ask()
        return
      case 'export':
        openExport()
        return
    }
  }
  return {
    run,
    sheet,
    closeSheet: () => {
      setSheet(false)
      setLooked(null)
    },
    looked,
  }
}
