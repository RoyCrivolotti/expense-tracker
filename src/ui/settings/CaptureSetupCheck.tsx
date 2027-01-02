import type { Ref } from 'react'
import type { SourceStatus } from '#src/data/captureStatusApi.ts'
import { lastCaptureText, overall, sourceState, type SourceState } from './captureSetup'
import styles from './CaptureSetupSetting.module.css'
import type { useCaptureSetup } from './useCaptureSetup'

const WAITING_TITLE: Record<SourceState, string> = {
  ok: 'Last payment captured',
  quiet: 'Nothing captured lately',
  unrecognised: 'Arriving, not read as a payment',
  waiting: 'Waiting for your first payment',
}

function lastText(status: SourceStatus | undefined): string {
  return status?.lastCaptureAt
    ? `Last payment captured ${lastCaptureText(status.lastCaptureAt, new Date())}, from ${status.source}.`
    : ''
}

/**
 * Requests the shortcut sent that the app could not read. Counts only: the request itself is never kept. Nobody typed the
 * fields of the `shared` shortcut, so there is nothing in it for the person to put right.
 */
function Unreadable({ count, shared }: { count: number; shared: boolean }) {
  if (count === 0) return null
  const requests = count === 1 ? '1 request' : `${count} requests`
  if (shared) {
    return (
      <p className={styles.warn}>
        {requests} from your shortcut in the last 7 days could not be read. Add the shortcut again, then connect it.
      </p>
    )
  }
  return (
    <p className={styles.warn}>
      {requests} from your shortcut in the last 7 days could not be read: check its fields. If your bank app&rsquo;s
      name has no Latin letters or digits, add a <b>source</b> field with a short name you type, such as <b>mybank</b>.
    </p>
  )
}

function WaitingText({
  state,
  status,
  neverUsed,
  unreadable,
}: {
  state: SourceState
  status: SourceStatus | undefined
  neverUsed: boolean
  unreadable: number
}) {
  if (state === 'ok') {
    const unread =
      status && status.unrecognised > 0
        ? ` ${status.unrecognised} of ${status.received} unread in the last 7 days.`
        : ''
    return (
      <p>
        {lastText(status)}
        {unread}
      </p>
    )
  }
  if (state === 'quiet') {
    return (
      <p>{lastText(status)} Nothing since. That may only mean no card payments; if you did pay, check the shortcut.</p>
    )
  }
  if (state === 'unrecognised') {
    return (
      <p>
        Notifications are reaching the app ({status?.received} in the last 7 days) but none was read as a payment: none
        showed an amount with its currency, or you muted its wording. The shortcut may also send the wrong fields.{' '}
        {lastText(status)}
      </p>
    )
  }
  // Requests that could not be read did reach the app, so "nothing has reached it" would be wrong.
  if (unreadable > 0) return null
  return (
    <p>
      Nothing has reached the app yet. Pay with your card; a small amount will do.
      {neverUsed ? ' Your key has not been used yet.' : ''}
    </p>
  )
}

/** What the box says while nothing has arrived, where the card knows more than that (`ConnectCard.tsx`). */
export interface NothingYet {
  title: string
  body: string
}

export function Waiting({
  setup,
  nothingYet,
  asking = false,
  box,
}: {
  setup: Pick<ReturnType<typeof useCaptureSetup>, 'status' | 'keys' | 'recheck' | 'error'>
  nothingYet?: NothingYet
  /** The person has to do something in Shortcuts now, which leads over what arrived before. */
  asking?: boolean
  /** Where a question that has been answered leaves the focus: on what the answer changed. */
  box?: Ref<HTMLDivElement>
}) {
  // A read that has not landed, or failed, says nothing about the phone: the card shows the error line, never a claim.
  if (setup.error) return null
  if (!setup.status) {
    return (
      <div className={styles.step} aria-live="polite">
        <span className={styles.stepTitle}>Checking</span>
      </div>
    )
  }
  const status = overall(setup.status.sources)
  const state = asking ? 'waiting' : sourceState(status, new Date())
  const known = state === 'waiting' ? nothingYet : undefined
  const neverUsed = setup.keys !== null && setup.keys.length > 0 && setup.keys.every((k) => !k.lastUsedAt)
  return (
    <div ref={box} tabIndex={-1} className={`${styles.step} ${styles[state]}`} aria-live="polite">
      <span className={styles.stepTitle}>{known?.title ?? WAITING_TITLE[state]}</span>
      <div className={styles.stepBody}>
        {known ? (
          <p>{known.body}</p>
        ) : (
          <WaitingText state={state} status={status} neverUsed={neverUsed} unreadable={setup.status.malformed} />
        )}
        <Unreadable count={setup.status.malformed} shared={nothingYet !== undefined} />
        <button type="button" className={styles.copy} onClick={setup.recheck}>
          Check again
        </button>
      </div>
    </div>
  )
}
