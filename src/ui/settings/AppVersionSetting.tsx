import { Card, SectionTitle } from '../components/primitives'
import styles from './AppVersionSetting.module.css'

/**
 * Which build this copy is, so whoever tests a release can tell what an installed app runs: it keeps its old code
 * until it has fetched and switched to the new.
 */
export function AppVersionSetting() {
  return (
    <>
      <SectionTitle>About this app</SectionTitle>
      <Card>
        <dl className={styles.list}>
          <div className={styles.row}>
            <dt>Version</dt>
            <dd className={styles.build}>{import.meta.env.VITE_BUILD_ID ?? 'unknown'}</dd>
          </div>
        </dl>
      </Card>
    </>
  )
}
