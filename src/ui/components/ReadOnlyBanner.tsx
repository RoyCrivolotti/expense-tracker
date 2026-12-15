import { LockIcon } from '../access/LockIcon'
import { EXIT_MS } from '../hooks/motion'
import { FoldingBanner } from './FoldingBanner'
import styles from './OfflineBanner.module.css'
import { Presence } from './Presence'

/** Says that the account may read and not write. The words are a placeholder until there is a way to lift it. */
export function ReadOnlyBanner({ show }: { show: boolean }) {
  return (
    <Presence show={show} exitMs={EXIT_MS.fold}>
      <FoldingBanner icon={<LockIcon />}>
        <p className={styles.title}>Keel is read-only for this account.</p>
      </FoldingBanner>
    </Presence>
  )
}
