import { useEffect, useRef, useState } from 'react'
import { fetchLeftToThem, type LeftToThem } from '#src/data/accountApi.ts'
import { inTheApp } from '#src/native/keelChannel.ts'
import { manageInApp } from '#src/native/storeOps.ts'

/** Apple's own page of a person's subscriptions, which opens the App Store's on an iPhone or a Mac. */
export const APPLE_SUBSCRIPTIONS = 'https://apps.apple.com/account/subscriptions'

/** What Keel knows after the person came back from Apple's screen: null until they have been there. */
export type Back = 'cancelled' | 'renews' | null

/**
 * Opens Apple's screen for the person's subscriptions: the iPhone app's own sheet, or Apple's page in a new tab. Once they
 * are back, Keel is asked again what renews, since they may have cancelled there. Keel hears of it from Apple, which can
 * take a while, so the line it then shows says so.
 */
export function useManage(setLeft: (left: LeftToThem | null) => void): { back: Back; open: () => void } {
  const [back, setBack] = useState<Back>(null)
  const away = useRef(false)
  const askAgain = () => {
    void fetchLeftToThem().then((found) => {
      if (found === null) return
      setLeft(found)
      setBack(found.renewing.length > 0 ? 'renews' : 'cancelled')
    })
  }
  // A page in another tab: back is when this one is looked at again.
  useEffect(() => {
    const seen = () => {
      if (document.visibilityState !== 'visible' || !away.current) return
      away.current = false
      askAgain()
    }
    document.addEventListener('visibilitychange', seen)
    return () => document.removeEventListener('visibilitychange', seen)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // Opened in the press itself: a browser lets a new tab open only then.
  const open = () => {
    if (inTheApp()) {
      void manageInApp().then(askAgain)
      return
    }
    away.current = true
    window.open(APPLE_SUBSCRIPTIONS, '_blank', 'noopener')
  }
  return { back, open }
}
