import styles from './Logo.module.css'

const EGG = 'M50 16 C63 16 71 34 71 46 C71 59 62 67 50 67 C38 67 29 59 29 46 C29 34 37 16 50 16 Z'
const NEST = 'M15 56 A35 28 0 0 0 85 56'

/**
 * The nest egg mark in the theme's own colours, so it follows light and dark. It is decoration
 * beside the app's name and says nothing to a screen reader.
 *
 * With `opening`, a small egg slides round the inside of the nest, settles and grows to its
 * place. The egg swings on a point above the bowl, which is what keeps it on the nest's curve.
 * `brief` plays a shorter opening in its place, one swing and a settle, where a screen waits on
 * it. `poised` is the moment before either: the nest alone, the egg not there yet.
 *
 * With `empty`, the egg is only a dotted outline: the nest is waiting for something. It never
 * moves, so it takes no opening.
 */
export function Logo({
  size = 24,
  opening = false,
  brief = false,
  poised = false,
  empty = false,
  onOpeningEnd,
}: {
  size?: number
  opening?: boolean
  brief?: boolean
  poised?: boolean
  empty?: boolean
  /** Called when the egg has reached its place. A mark that is not drawn never calls it. */
  onOpeningEnd?: () => void
}) {
  const motion = motionClasses(opening, brief, poised)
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
        <g className={motion.swing}>
          <path className={motion.egg} d={EGG} onAnimationEnd={opening ? onOpeningEnd : undefined} />
        </g>
      )}
      {/* The outline clears the nest by itself; the gap would only paint a band in the wrong ground. */}
      {empty ? null : <path className={styles.gap} d={NEST} />}
      <path className={styles.nest} d={NEST} />
    </svg>
  )
}

/** The classes that move the egg: the opening, the brief one, or the moment before. */
function motionClasses(
  opening: boolean,
  brief: boolean,
  poised: boolean,
): { swing: string | undefined; egg: string } {
  const swing = opening ? styles.swing : brief ? styles.swingBrief : undefined
  const grow = opening ? styles.grow : brief ? styles.growBrief : undefined
  return { swing, egg: [styles.egg, grow, poised ? styles.poised : undefined].filter(Boolean).join(' ') }
}
