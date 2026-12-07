import styles from './Logo.module.css'

const EGG = 'M50 16 C63 16 71 34 71 46 C71 59 62 67 50 67 C38 67 29 59 29 46 C29 34 37 16 50 16 Z'
const NEST = 'M15 56 A35 28 0 0 0 85 56'

/**
 * The nest egg mark in the theme's own colours, so it follows light and dark. It is decoration
 * beside the app's name and says nothing to a screen reader.
 */
export function Logo({ size = 24 }: { size?: number }) {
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
      <path className={styles.egg} d={EGG} />
      <path className={styles.gap} d={NEST} />
      <path className={styles.nest} d={NEST} />
    </svg>
  )
}
