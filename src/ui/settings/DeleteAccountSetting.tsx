import { useEffect } from 'react'
import type { Session } from '../access/sessionContext'
import { ChunkBoundary } from '../components/ChunkBoundary'
import { SheetUnavailable } from '../components/ChunkFallbacks'
import { chunked } from '../components/chunked'
import { Presence } from '../components/Presence'
import { Card, SectionTitle } from '../components/primitives'
import { EXIT_MS } from '../hooks/motion'
import type { ExpenseModel } from '../useExpenseData'
import { CARRIED_OVER, DELETES, DELETES_RENEWING, DELETE_ACCOUNT } from './deleteWords'
import { isCarriedOver, useDeleteWindow, useLeftToThem } from './useDeleteAccount'
import styles from './DeleteAccount.module.css'

/** Only somebody who opens it loads it. */
const deleteWindow = chunked(
  () => import('./DeleteAccountWindow'),
  (found) => found.DeleteAccountWindow,
)

/**
 * The third part of Settings, Account at a host of the app's own sign-in. It says beforehand that a subscription goes on,
 * when the server has said that one renews. The button stays in sight when it cannot be used, offline or with the sign-in
 * ended, since Apple wants it easy to find; the Account card above says why it is off.
 */
export function DeleteAccountSetting({
  session,
  model,
  off,
}: {
  session: Session
  /** For the export the window offers first. */
  model?: ExpenseModel | undefined
  off: boolean
}) {
  const carried = isCarriedOver(session.account)
  const left = useLeftToThem(!carried && session.sessions !== undefined)
  const { opened, open, close } = useDeleteWindow()
  // Here before it is pressed, as every part the app may need offline is: the press itself may come with a poor connection.
  useEffect(() => {
    if (!off && !carried) deleteWindow.prefetch()
  }, [off, carried])
  return (
    <>
      <SectionTitle>{DELETE_ACCOUNT}</SectionTitle>
      <Card>
        {carried ? (
          <p className={styles.text}>{CARRIED_OVER}</p>
        ) : (
          <div className={styles.part}>
            <p className={styles.text}>{left?.renewing.length ? DELETES_RENEWING : DELETES}</p>
            <button
              type="button"
              className={styles.delete}
              aria-disabled={off}
              onClick={() => {
                if (!off) open()
              }}
            >
              {DELETE_ACCOUNT}
            </button>
          </div>
        )}
      </Card>
      <Presence show={opened !== null} exitMs={EXIT_MS.sheet}>
        <ChunkBoundary
          fallback={(retry) => <SheetUnavailable title="Couldn't load this screen" retry={retry} onClose={close} />}
        >
          <deleteWindow.Component session={session} model={model} returned={opened?.returned ?? null} onClose={close} />
        </ChunkBoundary>
      </Presence>
    </>
  )
}
