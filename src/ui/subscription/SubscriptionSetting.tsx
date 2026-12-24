import { inTheApp } from '#src/native/keelChannel.ts'
import type { Session } from '../access/sessionContext'
import { Card, SectionTitle } from '../components/primitives'
import { useConnectivity } from '../hooks/useConnectivity'
import { Egg } from './Egg'
import { askForPlans } from './plansAsk'
import { OFFLINE, settingWords } from './settingWords'
import { BUTTON } from './subscriptionWords'
import { useNow } from './useNow'
import { signInOf, useStanding } from './useStanding'
import { useSubscriptionActs } from './useSubscriptionActs'
import { LookedLine } from './WhereToBuy'
import styles from './SubscriptionSetting.module.css'

/** Settings has no Export of its own to lead to: it is on the Data tab, as ever. */
const NOWHERE = () => undefined

/**
 * Settings, Account, Subscription: what the person has, what it means, one way on, and the egg that tells it (full while
 * paid for, emptying over the free month, an outline without one). Buying goes the way + does
 * (`askForPlans`), so the plans and what comes of them are the card's, wherever they are opened from.
 */
export function SubscriptionSetting({ session }: { session: Session }) {
  const online = useConnectivity()
  const now = useNow()
  const acts = useSubscriptionActs(session, NOWHERE, () => askForPlans('see'))
  const first = signInOf(session)
  const place = { inApp: inTheApp(), first, empty: false }
  // The day the ledger may be removed, from what the Dashboard reads it from, so the two say the same.
  const standing = useStanding(session, now)
  const removal =
    standing.kind === 'barred' && standing.removeAfter
      ? { barred: standing.barred, removeAfter: standing.removeAfter }
      : null
  const words = online ? settingWords(session.entitlement, session.freeMonth, now, place, removal) : OFFLINE
  const { act } = words
  return (
    <>
      <SectionTitle>Subscription</SectionTitle>
      <Card className={words.warn ? styles.warn : undefined}>
        <div className={styles.head}>
          {words.egg === null ? null : <Egg share={words.egg} />}
          <div className={styles.words}>
            <p className={styles.name}>{words.name}</p>
            {words.text.map((line) => (
              <p key={line} className={styles.text}>
                {line}
              </p>
            ))}
          </div>
        </div>
        {act ? (
          <button
            type="button"
            className={act.main ? styles.act : `${styles.act} ${styles.quiet}`}
            onClick={() => acts.run(act.act)}
          >
            {BUTTON[act.act]}
          </button>
        ) : null}
        {act?.act === 'subscribed' ? <LookedLine looked={acts.looked} first={first} /> : null}
      </Card>
    </>
  )
}
