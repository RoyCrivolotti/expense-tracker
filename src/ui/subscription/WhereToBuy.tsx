import { ConfirmFrame } from '../components/ConfirmSheet'
import confirm from '../components/ConfirmSheet.module.css'
import { Notice } from '../components/Notice'
import { PresenceValue } from '../components/Presence'
import { EXIT_MS } from '../hooks/motion'
import {
  BUTTON,
  NOT_NOW,
  SHEET_TITLE,
  UNREACHABLE,
  CANT_CHECK_LINE,
  nothingFound,
  sheetText,
  type Place,
} from './subscriptionWords'
import type { Looked } from './useSubscriptionActs'
import styles from './SubscriptionNotice.module.css'

/** What [I've subscribed] found, said under it until it is pressed again. */
export function LookedLine({ looked, first }: { looked: Looked; first: Place['first'] }) {
  return (
    <div role="status" className={looked ? styles.looked : undefined}>
      <PresenceValue value={looked} exitMs={EXIT_MS.fold}>
        {(found) => (
          <Notice
            lines={found === 'nothing' ? nothingFound(first) : [found === 'unanswered' ? CANT_CHECK_LINE : UNREACHABLE]}
          />
        )}
      </PresenceValue>
    </div>
  )
}

/** In a browser, where nothing is sold: where to buy, and the way to say it is done. */
export function WhereToBuy({
  first,
  looked,
  onSubscribed,
  onClose,
}: {
  first: Place['first']
  looked: Looked
  onSubscribed: () => void
  onClose: () => void
}) {
  return (
    <ConfirmFrame onCancel={onClose} labelledBy="buy-title" describedBy="buy-text" long>
      <h2 id="buy-title" className={confirm.title}>
        {SHEET_TITLE}
      </h2>
      <p id="buy-text" className={confirm.message}>
        {sheetText(first)}
      </p>
      <LookedLine looked={looked} first={first} />
      <div className={confirm.actions}>
        <button type="button" className={confirm.cancel} onClick={onClose}>
          {NOT_NOW}
        </button>
        <button type="button" className={confirm.confirm} onClick={onSubscribed}>
          {BUTTON.subscribed}
        </button>
      </div>
    </ConfirmFrame>
  )
}
