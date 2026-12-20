import type { LeftToThem } from '#src/data/accountApi.ts'
import confirm from '../components/ConfirmSheet.module.css'
import { Title, type Heading } from './deleteParts'
import {
  BACK_CANCELLED,
  CANCEL,
  CANT_CHECK,
  CONTINUE,
  MANAGE,
  PAYMENT_FAILED,
  SUBSCRIPTION_TITLE,
  WITHOUT_CANCELLING,
  backStillRenews,
  renewsLine,
} from './deleteWords'
import type { Back } from './useManage'
import styles from './DeleteAccount.module.css'

/** Apple's statuses of a subscription in billing retry and in its grace period: a payment that failed. */
const PAYMENT_FAILING = new Set([3, 4])

/** What renews first, as the sheet before the main one says it; Keel couldn't tell when `left` is null. */
function subscriptionLine(left: LeftToThem | null): string {
  const [renewing] = left?.renewing ?? []
  if (!renewing) return CANT_CHECK
  return PAYMENT_FAILING.has(renewing.status) ? PAYMENT_FAILED : renewsLine(renewing.renewsAt)
}

/** First, the subscription: cancelling it is the person's, with Apple, and deleting never does it. */
export function SubscriptionSheet({
  heading,
  left,
  manage,
  onContinue,
  onCancel,
}: {
  heading: Heading
  left: LeftToThem | null
  manage: { back: Back; open: () => void }
  onContinue: () => void
  onCancel: () => void
}) {
  const [renewing] = left?.renewing ?? []
  const line =
    manage.back === 'cancelled'
      ? BACK_CANCELLED
      : manage.back === 'renews'
        ? backStillRenews(renewing?.renewsAt ?? null)
        : subscriptionLine(left)
  return (
    <>
      <Title heading={heading}>{SUBSCRIPTION_TITLE}</Title>
      <div id="delete-text" className={styles.lines} role="status">
        <p>{line}</p>
      </div>
      <div className={styles.stack}>
        {manage.back === 'cancelled' ? (
          <button type="button" className={confirm.confirm} onClick={onContinue}>
            {CONTINUE}
          </button>
        ) : (
          <>
            <button type="button" className={confirm.confirm} onClick={manage.open}>
              {MANAGE}
            </button>
            <button type="button" className={confirm.cancel} onClick={onContinue}>
              {WITHOUT_CANCELLING}
            </button>
          </>
        )}
        <button type="button" className={confirm.cancel} onClick={onCancel}>
          {CANCEL}
        </button>
      </div>
    </>
  )
}
