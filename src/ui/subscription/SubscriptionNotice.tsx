import { useContext, useEffect, useRef } from 'react'
import { inTheApp } from '#src/native/keelChannel.ts'
import type { Session } from '../access/sessionContext'
import { SignInEndedContext } from '../access/signInEnded'
import { PresenceValue } from '../components/Presence'
import { EXIT_MS } from '../hooks/motion'
import { useConnectivityState } from '../hooks/useConnectivityState'
import type { Standing } from './standing'
import { Card, Fold, Line } from './NoticeCard'
import { OutcomeCard, OutcomeSheet } from './PurchaseCards'
import { cardWords, lineWords, type Act, type Place } from './subscriptionWords'
import { announced, inCard, type Outcome } from './purchaseOutcome'
import { STILL_WAITING } from './purchaseWords'
import { usePlansAnswer, useSubscriptionToasts } from './usePlansAnswer'
import { usePurchase, useRefreshWhileRenewing } from './usePurchase'
import { useNow } from './useNow'
import { signInOf, useStanding } from './useStanding'
import { useSubscriptionActs, type Acts } from './useSubscriptionActs'
import { WhereToBuy } from './WhereToBuy'
import styles from './SubscriptionNotice.module.css'

/**
 * What the head of the tab says: what a purchase came to, on whichever tab it was made, or else the card on the Dashboard
 * and the line elsewhere. Nothing while something else speaks for the whole app (offline, a saved copy, a sign-in that
 * has ended), since what the server said of the subscription is not known then.
 */
function useWhatToSay(
  { standing, now }: { standing: Standing; now: number },
  session: Session,
  outcome: Outcome | null,
  place: Place,
  dashboard: boolean,
) {
  const { onCopy } = useConnectivityState()
  const ended = useContext(SignInEndedContext)
  const quiet = onCopy || ended || session.signIns === undefined
  const told = inCard(outcome) ? outcome : null
  const card = dashboard && !quiet && !told ? cardWords(standing, now, place) : null
  const line = dashboard || quiet || told ? null : lineWords(standing)
  return { told, card, line }
}

/** What is said over the page: where to buy, in a browser, and a purchase that was another account's or never began. */
function Sheets({
  acts,
  first,
  outcome,
  close,
}: {
  acts: Acts
  first: Place['first']
  outcome: Outcome | null
  close: () => void
}) {
  return (
    <>
      <PresenceValue value={acts.sheet} exitMs={EXIT_MS.sheet}>
        {(kind) => (
          <WhereToBuy
            kind={kind}
            first={first}
            looked={acts.looked}
            onSubscribed={() => acts.run('subscribed')}
            onClose={acts.closeSheet}
            returnTo={acts.sheetReturnTo}
          />
        )}
      </PresenceValue>
      <PresenceValue value={outcome && !inCard(outcome) ? outcome : null} exitMs={EXIT_MS.sheet}>
        {(shown) => <OutcomeSheet outcome={shown} onClose={close} />}
      </PresenceValue>
    </>
  )
}

/**
 * Where the subscription stands, at the head of a tab of a person signed in with the app's own sign-in: the whole story
 * on the Dashboard, one line on the others, and nothing while there is nothing to say. Never at the old address, and
 * never while the app shows a saved copy, which says so itself.
 */
export function SubscriptionNotice({
  session,
  dashboard,
  empty,
  openExport,
}: {
  session: Session
  /** On the Dashboard the card says everything; elsewhere one line says why nothing can be changed. */
  dashboard: boolean
  /** Nothing is in the ledger. */
  empty: boolean
  openExport: () => void
}) {
  const first = signInOf(session)
  const now = useNow()
  const standing = useStanding(session, now)
  // The lines said over a form lead to the same buttons as the card's.
  const runLater = useRef<(act: Act) => void>(() => undefined)
  const toasts = useSubscriptionToasts(standing, (act) => runLater.current(act))
  const purchase = usePurchase(session.ask, session.entitlement?.entitled, toasts.thanked)
  useRefreshWhileRenewing(session.entitlement, session.ask)
  const acts = useSubscriptionActs(session, openExport, purchase.buy)
  useEffect(() => {
    runLater.current = acts.run
  })
  usePlansAnswer({ buy: purchase.buy, whereToBuy: acts.whereToBuy, notSaved: toasts.notSaved, standing })
  const { outcome } = purchase
  const place = { inApp: inTheApp(), first, empty }
  const { told, card, line } = useWhatToSay({ standing, now }, session, outcome, place, dashboard)
  return (
    <>
      {/* One announcement of each change of what a purchase came to: the minute's tries do not change it. */}
      <p className={styles.spoken} aria-live="polite">
        {announced(told)}
      </p>
      {purchase.waitingNoted && !told ? <p className={styles.stillWaiting}>{STILL_WAITING}</p> : null}
      <PresenceValue value={told} exitMs={EXIT_MS.fold}>
        {(shown) => (
          <Fold>
            <OutcomeCard outcome={shown} onTry={purchase.tryNow} onClose={purchase.close} />
          </Fold>
        )}
      </PresenceValue>
      <PresenceValue value={card} exitMs={EXIT_MS.fold}>
        {(words) => (
          <Fold>
            <Card words={words} run={acts.run} looked={acts.looked} first={first} />
          </Fold>
        )}
      </PresenceValue>
      <PresenceValue value={line} exitMs={EXIT_MS.fold}>
        {(words) => (
          <Fold>
            <Line words={words} run={acts.run} />
          </Fold>
        )}
      </PresenceValue>
      <Sheets acts={acts} first={first} outcome={outcome} close={purchase.close} />
    </>
  )
}
