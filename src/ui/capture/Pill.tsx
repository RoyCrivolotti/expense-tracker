import type { MouseEvent } from 'react'
import styles from './ReviewList.module.css'

/**
 * A button of the list, in a tap area larger than its face. `acts` is what it says it acts on. Without it the button does
 * what its row does, so only the row is announced and reached by Tab.
 */
export function Pill({
  face,
  look,
  acts,
  onPress,
}: {
  face: string
  look: 'add' | 'review' | 'outline'
  acts?: string | null | undefined
  onPress: (e: MouseEvent<HTMLButtonElement>) => void
}) {
  return (
    <button
      type="button"
      className={styles.pill}
      {...(acts ? { 'aria-label': acts } : { tabIndex: -1, 'aria-hidden': true })}
      onClick={onPress}
    >
      <span className={`${styles.face} ${styles[look]}`}>{face}</span>
    </button>
  )
}
