import styles from './Logo.module.css'

const EGG = 'M50 16 C63 16 71 34 71 46 C71 59 62 67 50 67 C38 67 29 59 29 46 C29 34 37 16 50 16 Z'
const NEST = 'M15 56 A35 28 0 0 0 85 56'

/**
 * The nest egg mark in the theme's own colours, so it follows light and dark. It is decoration
 * beside the app's name and says nothing to a screen reader.
 *
 * With `opening`, a small egg slides round the inside of the nest, settles and grows to its
 * place. The egg swings on a point above the bowl, which is what keeps it on the nest's curve.
 *
 * With `empty`, the egg is only a dotted outline: the nest is waiting for something. It never
 * moves, so it takes no opening.
 */
export function Logo({
  size = 24,
  opening = false,
  empty = false,
  onOpeningEnd,
}: {
  size?: number
  opening?: boolean
  empty?: boolean
  /** Called when the egg has reached its place. A mark that is not drawn never calls it. */
  onOpeningEnd?: () => void
}) {
  return (
    <svg
      className={styles.logo}
      viewBox="0 0 100 100"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      data-testid="logo"
    >
      {empty ? (
        <path className={styles.emptyEgg} d={EGG} />
      ) : (
        <g className={opening ? styles.swing : undefined}>
          <path
            className={opening ? `${styles.egg} ${styles.grow}` : styles.egg}
            d={EGG}
            onAnimationEnd={opening ? onOpeningEnd : undefined}
          />
        </g>
      )}
      {/* The outline clears the nest by itself; the gap would only paint a band in the wrong ground. */}
      {empty ? null : <path className={styles.gap} d={NEST} />}
      <path className={styles.nest} d={NEST} />
    </svg>
  )
}
