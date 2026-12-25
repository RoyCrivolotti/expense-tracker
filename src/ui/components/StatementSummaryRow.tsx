import { shortDayLabel } from '../format'
import { Money } from './Money'
import { CardPaymentIcon } from '../icons'
import styles from './StatementSummaryRow.module.css'
import { statementOwes } from './statementOwes'

interface Props {
  name: string
  subtitle?: string | undefined
  amountCents: number
  paid: boolean
  paidOn?: string | undefined
  disabled?: boolean
  onPress?: (() => void) | undefined
  /** Puts a "Mark as paid today" button under the row. The caller offers it only while a statement is due. */
  onMarkPaidToday?: (() => void) | undefined
  /** Drawn straight on its section's card, with no tinted box of its own, so the section stays one surface. */
  plain?: boolean
}

function statusText(
  paid: boolean,
  amountCents: number,
  paidOn?: string,
): string {
  if (amountCents === 0) return 'Nothing to settle'
  const done = amountCents < 0 ? 'Settled' : 'Paid'
  if (!paid) return amountCents < 0 ? 'Nothing to pay' : 'Due'
  return paidOn ? `${done} · ${shortDayLabel(paidOn)}` : done
}

/** Nothing to settle, or a credit not yet settled, is neither due nor done, so it keeps the muted meta colour. */
function statusTone(
  paid: boolean,
  amountCents: number,
): string | undefined {
  if (amountCents === 0) return undefined
  if (paid) return styles.paid
  return statementOwes(amountCents) ? styles.due : undefined
}

/** What a month comes to: a charge with its minus, a credit as money coming back, or a muted zero. */
function StatementAmount({ amountCents }: { amountCents: number }) {
  if (amountCents < 0) {
    return (
      <span className={`${styles.amount} ${styles.amountCredit}`}>
        Credit <Money cents={-amountCents} />
      </span>
    )
  }
  return (
    <Money
      cents={amountCents}
      type={amountCents === 0 ? undefined : 'expense'}
      signed
      className={`${styles.amount}${amountCents === 0 ? ` ${styles.amountMuted}` : ''}`}
    />
  )
}

function itemClass(plain: boolean | undefined): string | undefined {
  return plain ? `${styles.item} ${styles.plain}` : styles.item
}

/**
 * Single presentational row for a card statement: icon, name, status, amount.
 * Used on Dashboard, Settings, and Transactions; the Dashboard and Settings draw it plain on their cards. Tapping it
 * opens the statement's sheet; the Dashboard also offers a one-tap button under a due row.
 */
export function StatementSummaryRow({
  name,
  subtitle,
  amountCents,
  paid,
  paidOn,
  disabled = false,
  onPress,
  onMarkPaidToday,
  plain,
}: Props) {
  const tappable = Boolean(onPress)
  const Tag = tappable ? 'button' : 'div'
  const status = statusText(paid, amountCents, paidOn)

  // The button is a sibling of the row, never inside it: a button cannot hold a button.
  return (
    <div className={itemClass(plain)}>
      <Tag
        type={tappable ? 'button' : undefined}
        className={[styles.row, tappable ? styles.rowButton : '', onMarkPaidToday ? styles.rowAboveAction : ''].join(
          ' ',
        )}
        {...(tappable ? { onClick: onPress, disabled } : {})}
      >
        <span className={styles.iconWrap} aria-hidden>
          <span className={styles.icon}>
            <CardPaymentIcon />
          </span>
        </span>
        <div className={styles.body}>
          <p className={styles.title}>{name}</p>
          <p className={styles.meta}>
            {subtitle ? `${subtitle} · ` : ''}
            <span className={statusTone(paid, amountCents)}>{status}</span>
          </p>
        </div>
        <span className={styles.end}>
          <StatementAmount amountCents={amountCents} />
          {tappable ? (
            <span className={styles.chevron} aria-hidden>
              ›
            </span>
          ) : null}
        </span>
      </Tag>
      {onMarkPaidToday ? (
        <button type="button" className={`${styles.markPaid} tapActive`} disabled={disabled} onClick={onMarkPaidToday}>
          Mark as paid today <span className={styles.srOnly}>for {name}</span>
        </button>
      ) : null}
    </div>
  )
}
