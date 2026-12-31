import type { ReactNode } from 'react'
import styles from './AsSent.module.css'

/**
 * The fields of a form that adds something. From the press until it is known how it ended (`when`) they show what was
 * sent and take no changes: one made meanwhile would be on screen and not in what is saved. The wrapper is always there,
 * so nothing inside starts over.
 */
export function AsSent({ when, children }: { when: boolean; children: ReactNode }) {
  return (
    <div className={styles.fields} inert={when}>
      {children}
    </div>
  )
}
