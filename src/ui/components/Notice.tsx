import type { ReactNode } from 'react'
import { FoldingBanner } from './FoldingBanner'
import styles from './OfflineBanner.module.css'

/**
 * A line, or a line over a quieter second one, in the app's own notice box, for a live region that is there before it.
 * `unsaid` draws the same box at the same size with the words out of the page's text: no reader, search or copy finds them.
 */
export function Notice({
  lines: [title, sub],
  icon,
  unsaid = false,
}: {
  lines: readonly [string, string?]
  icon?: ReactNode
  unsaid?: boolean
}) {
  const said = (text: string) => (unsaid ? { 'data-unsaid': text } : { children: text })
  return (
    <FoldingBanner icon={icon} live={false} centred>
      <p className={styles.title} {...said(title)} />
      {sub === undefined ? null : (
        <>
          {' '}
          <p className={styles.sub} {...said(sub)} />
        </>
      )}
    </FoldingBanner>
  )
}
