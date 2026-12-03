import type { ReactNode } from 'react'
import { EXIT_MS, exitVars } from '../hooks/motion'
import { useKeptPlaces } from '../hooks/useKeptPlaces'
import { PresenceValue } from './Presence'
import styles from './Folds.module.css'

export interface FoldItem {
  key: string
  className?: string | undefined
  node: ReactNode
}

/**
 * A run of items that fold away when they leave and unfold when they come back, so what is under them slides instead
 * of jumping. What is there at first just is, unless `arriving`.
 *
 * An item leaves as it was last drawn. `useExit` is not asked whether it leaves: it also says so of everything in a
 * sheet that is closing, and a closing sheet slides away whole.
 */
export function Folds({
  items,
  as: Tag = 'div',
  arriving = false,
}: {
  items: readonly FoldItem[]
  as?: 'div' | 'li'
  arriving?: boolean
}) {
  const places = useKeptPlaces(
    items.map((item) => item.key),
    arriving,
  )
  const byKey = new Map(items.map((item) => [item.key, item]))
  return places.map(({ key, arrived }) => {
    const item = byKey.get(key)
    const move = item ? (arrived ? styles.arriving : '') : styles.leaving
    return (
      <PresenceValue key={key} value={item} exitMs={EXIT_MS.fold}>
        {(held) => (
          <Tag
            className={`${styles.fold} ${move} ${held.className ?? ''}`}
            style={exitVars(!item, EXIT_MS.fold)}
            inert={!item}
          >
            <div className={styles.inner}>{held.node}</div>
          </Tag>
        )}
      </PresenceValue>
    )
  })
}

/** One part that is only there at times, such as a heading over some rows. */
export function Fold({
  show,
  className,
  arriving = false,
  children,
}: {
  show: boolean
  className?: string | undefined
  arriving?: boolean
  children: ReactNode
}) {
  return <Folds arriving={arriving} items={show ? [{ key: 'part', className, node: children }] : []} />
}

/** What the folds are in. Nothing in it takes a press while one of them is leaving (see `Folds.module.css`). */
export function FoldHolder({ className = '', children }: { className?: string; children: ReactNode }) {
  return <div className={`${styles.holder} ${className}`}>{children}</div>
}

/** Text that fades into its new wording in place, as long as a fold takes. Its parent is a grid of one cell. */
export function FadingText({
  text,
  className = '',
  children = text,
}: {
  text: string
  className?: string | undefined
  children?: ReactNode
}) {
  const places = useKeptPlaces([text])
  return places.map(({ key, arrived }) => {
    const now = key === text
    return (
      <PresenceValue key={key} value={now ? { children } : null} exitMs={EXIT_MS.fold}>
        {(held) => (
          <span
            className={`${styles.text} ${now ? (arrived ? styles.fadeIn : '') : styles.fadeOut} ${className}`}
            style={exitVars(!now, EXIT_MS.fold)}
            aria-hidden={now ? undefined : true}
          >
            {held.children}
          </span>
        )}
      </PresenceValue>
    )
  })
}
