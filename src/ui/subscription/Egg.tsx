import { useId, type CSSProperties } from 'react'
import styles from './Egg.module.css'

/**
 * The mark's own paths (`Logo.tsx`). Copied rather than imported: importing them would split the logo, which every launch
 * draws, out of the start-up file into a chunk of its own, which costs every launch more than these two lines.
 */
const EGG = 'M50 16 C63 16 71 34 71 46 C71 59 62 67 50 67 C38 67 29 59 29 46 C29 34 37 16 50 16 Z'
const NEST = 'M15 56 A35 28 0 0 0 85 56'

/** The egg's top and bottom in the mark's own drawing: the share is a height between them. */
const TOP = 16
const BOTTOM = 67

/**
 * Keel's mark as the sign of the subscription (Roy: "the egg tells it"): full while it is paid for, emptying over the
 * free month or a cancelled period, and a dashed outline when there is none. Orange stays a shape here, never words.
 * `from` fills it from that share up to `share` once it is drawn, unless the person asked for less movement. It says
 * nothing to a screen reader: the words beside it say it all.
 */
export function Egg({
  share,
  from,
  size = 58,
  inverse = false,
}: {
  share: number
  from?: number
  size?: number
  /** On a ground of the text's colour, as a toast is: the nest is drawn in the page's. */
  inverse?: boolean
}) {
  const clip = useId()
  const fill = Math.min(1, Math.max(0, share))
  const level = (part: number) => BOTTOM - (BOTTOM - TOP) * part
  const rise = from === undefined ? undefined : ({ '--egg-from': `${level(from) - level(fill)}px` } as CSSProperties)
  return (
    <svg className={styles.egg} width={size} height={size} viewBox="6 10 88 82" aria-hidden="true" focusable="false">
      <clipPath id={clip}>
        <rect className={rise ? styles.rising : undefined} style={rise} x="20" y={level(fill)} width="60" height="60" />
      </clipPath>
      {fill < 1 ? <path className={styles.outline} d={EGG} /> : null}
      {fill > 0 ? (
        <path className={styles.filled} d={EGG} clipPath={fill < 1 || rise ? `url(#${clip})` : undefined} />
      ) : null}
      <path className={inverse ? `${styles.nest} ${styles.inverse}` : styles.nest} d={NEST} />
    </svg>
  )
}
