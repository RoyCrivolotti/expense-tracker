import { Card } from '../components/primitives'
import styles from './AccessRequestsSetting.module.css'

export function AccessRequestsSetting({ pendingCount }: { pendingCount: number }) {
  return (
    <Card title="Admin">
      <div className={styles.row}>
        <p className={styles.hint}>
          Approve or reject requests, toggle group access, revoke users, and review last-seen activity.
        </p>
        <a className={styles.link} href="/access/admin">
          Manage access
          {pendingCount > 0 ? (
            <span className={styles.badge} aria-label={`${pendingCount} pending`}>
              {pendingCount}
            </span>
          ) : null}
        </a>
      </div>
    </Card>
  )
}
