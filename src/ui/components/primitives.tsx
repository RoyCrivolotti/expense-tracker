import type { ReactNode } from 'react'
import { Logo } from './Logo'
import { Money } from './Money'
import type { TxnType } from '#src/types.ts'
import styles from './primitives.module.css'

interface CardProps {
  children: ReactNode
  className?: string | undefined
  /** The section's name, a level 2 heading at the top of the card. A control inside it goes to the line's other end. */
  title?: ReactNode
  /** What changes the card's contents (a sort, a switch), at the other end of the title's line or, with no room, under it. */
  control?: ReactNode
  /** The title's heading level, 3 where the card sits under a heading of the page's own. */
  titleLevel?: 2 | 3
}

export function Card({ children, className, title, control, titleLevel = 2 }: CardProps) {
  const Heading = `h${titleLevel}` as const
  return (
    <section className={`${styles.card} ${className ?? ''}`}>
      {title ? (
        <div className={styles.cardHead}>
          <Heading className={styles.cardTitle}>{title}</Heading>
          {control}
        </div>
      ) : null}
      {children}
    </section>
  )
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className={styles.sectionTitle}>
      <h2>{children}</h2>
      {action}
    </div>
  )
}

interface KpiProps {
  label: string
  cents: number
  type?: TxnType | undefined
  signed?: boolean | undefined
  hint?: string | undefined
}

export function Kpi({ label, cents, type, signed, hint }: KpiProps) {
  return (
    <div className={styles.kpi}>
      <span className={styles.kpiLabel}>{label}</span>
      <Money cents={cents} type={type} signed={signed} figure className={styles.kpiValue} />
      {hint && <span className={styles.kpiHint}>{hint}</span>}
    </div>
  )
}

export function Pill({
  children,
  tone = 'neutral',
  title,
}: {
  children: ReactNode
  tone?: 'neutral' | 'success' | 'warning' | 'danger'
  title?: string | undefined
}) {
  return (
    <span className={`${styles.pill} ${styles[tone]}`} title={title}>
      {children}
    </span>
  )
}

/**
 * A message where content will be. `firstTime` is for a place that has never held anything
 * (no goals, no budgets, no transactions yet): it shows the empty nest. A place that is empty
 * only for now, such as a search with no results or a failed read, keeps the plain diamond, so
 * the nest still means "start here" the tenth time it is seen.
 */
export function EmptyState({
  children,
  actionLabel,
  onAction,
  firstTime = false,
}: {
  children: ReactNode
  actionLabel?: string | undefined
  onAction?: (() => void) | undefined
  firstTime?: boolean
}) {
  return (
    <div className={styles.emptyWrap}>
      {firstTime ? (
        <Logo size={60} empty />
      ) : (
        <span className={styles.emptyIcon} aria-hidden>
          ◇
        </span>
      )}
      <p className={styles.emptyMessage}>{children}</p>
      {actionLabel && onAction ? (
        <button type="button" className={styles.emptyAction} onClick={onAction}>
          {actionLabel}
        </button>
      ) : null}
    </div>
  )
}
