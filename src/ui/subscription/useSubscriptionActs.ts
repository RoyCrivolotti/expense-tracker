import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchAccessStatus } from '#src/data/accessApi.ts'
import { ApiError, isSignInWanted } from '#src/data/apiClient.ts'
import { inTheApp } from '#src/native/keelChannel.ts'
import { refreshWithApple } from '#src/native/purchase.ts'
import { manageInApp } from '#src/native/storeOps.ts'
import type { Session } from '../access/sessionContext'
import type { Act } from './subscriptionWords'
import { lastPressed } from './plansAsk'

/** Apple's own page of a person's subscriptions, as Settings opens it (`useManage`, which a chunk of Settings keeps). */
export const APPLE_SUBSCRIPTIONS = 'https://apps.apple.com/account/subscriptions'

/**
 * What [I've subscribed] found: nothing yet, an answer that was no answer, or none at all. Null before it is pressed, and
 * while it asks.
 */
export type Looked = 'nothing' | 'unanswered' | 'unreachable' | null

/** Where to buy a subscription, or that Keel can't check the one there is: never a purchase then. */
export type SheetKind = 'buy' | 'cant-check'
/** What came of the sheet: she may write, she may not, or Keel could check after all and she has no subscription. */
export type SheetAnswer = boolean | 'none'

export interface Acts {
  /** Does what a button says. `subscribe` in a browser opens the sheet that says where to buy. */
  run: (act: Act) => void
  /**
   * Opens the sheet for something the person tried: where to buy, true once [I've subscribed] finds it; or, while Keel
   * can't check, the sheet that says so, true once [Try again] finds she may write.
   */
  whereToBuy: (kind?: SheetKind) => Promise<SheetAnswer>
  /** The sheet up, if any: where to buy, in a browser, or that Keel can't check. */
  sheet: SheetKind | null
  /** What the sheet gives focus back to as it goes: the button pressed for it. */
  sheetReturnTo: HTMLElement | null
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
      void refreshWithApple().finally(ask)
    }
    document.addEventListener('visibilitychange', seen)
    return () => document.removeEventListener('visibilitychange', seen)
  }, [ask])
  return useCallback(() => {
    away.current = true
  }, [])
}

/**
 * The sheet that says where to buy, in a browser, and what [I've subscribed] found. Something the person tried while it is
 * up waits for it: done once there is a subscription, dropped when it closes.
 */
function useWhereToBuySheet(ask: () => void) {
  const [shown, setShown] = useState<SheetKind | null>(null)
  const [looked, setLooked] = useState<Looked>(null)
  const [returnTo, setReturnTo] = useState<HTMLElement | null>(null)
  const waiting = useRef<((may: SheetAnswer) => void) | null>(null)
  const settle = useCallback((may: SheetAnswer) => {
    waiting.current?.(may)
    waiting.current = null
  }, [])
  // One question at a time: a second press while the first is out would only ask the same again.
  const looking = useRef(false)
  const lookAgain = useCallback(async () => {
    if (looking.current) return
    looking.current = true
    setLooked(null)
    try {
      const status = await fetchAccessStatus()
      if (status.mayWrite) {
        setShown(null)
        ask()
        return settle(true)
      }
      // Still no word of the subscription: Keel can't check it yet. Any other answer is said by the card, once asked.
      if (!status.entitlement) return setLooked('unanswered')
      if (shown === 'cant-check') {
        setShown(null)
        ask()
        return settle('none')
      }
      setLooked('nothing')
    } catch (error) {
      // Keel answered and would not say: not the network's fault.
      setLooked(error instanceof ApiError || isSignInWanted(error) ? 'unanswered' : 'unreachable')
    } finally {
      looking.current = false
    }
  }, [ask, settle, shown])
  const open = (kind: SheetKind = 'buy') => {
    settle(false)
    setLooked(null)
    setReturnTo(lastPressed())
    setShown(kind)
    return new Promise<SheetAnswer>((resolve) => (waiting.current = resolve))
  }
  const close = () => {
    setShown(null)
    setLooked(null)
    settle(false)
  }
  return { shown, looked, returnTo, lookAgain, open, close }
}

/**
 * What the subscription's buttons do. Only the server says whether the person may write: after Apple's screens, and after
 * [I've subscribed], it is asked again, and nothing here decides anything from what the app or the page saw.
 */
export function useSubscriptionActs(
  session: Session,
  openExport: () => void,
  buy: () => Promise<boolean>,
): Acts {
  const { ask } = session
  const sheet = useWhereToBuySheet(ask)
  const goneToApple = useAskOnReturn(ask)

  const run = (act: Act) => {
    switch (act) {
      case 'subscribe':
      case 'see-plans':
        if (inTheApp()) void buy()
        else void sheet.open()
        return
      case 'subscribed':
        void sheet.lookAgain()
        return
      case 'manage':
        // Opened in the press itself: a browser lets a new tab open only then.
        if (inTheApp()) void manageInApp().then(refreshWithApple).finally(ask)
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
    whereToBuy: sheet.open,
    sheet: sheet.shown,
    sheetReturnTo: sheet.returnTo,
    closeSheet: sheet.close,
    looked: sheet.looked,
  }
}
