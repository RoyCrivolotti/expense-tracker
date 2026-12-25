import { useRef } from 'react'
import type { LeftToThem } from '#src/data/accountApi.ts'
import type { Session } from '../access/sessionContext'
import type { Provider } from '../access/signInWords'
import { useStandsStill } from '../access/useStandsStill'
import confirm from '../components/ConfirmSheet.module.css'
import type { ExpenseModel } from '../expenseModel'
import { Confirming, Problems, Scrolling, Title, type Heading } from './deleteParts'
import {
  CANCEL,
  DELETE_ACCOUNT,
  DELETING,
  EXPORT,
  EXPORT_DETAIL,
  EXPORT_TITLE,
  LAST_STEP,
  LAST_TEXT,
  LAST_TEXT_UNCONFIRMED,
  LAST_TITLE,
  MAIN_TITLE,
  MANAGE,
  POINTS,
  freeMonthPoint,
  SHORTCUT_POINT,
  STILL_RUNNING,
  TRY_AGAIN,
  alreadyCancelled,
  type DeleteProblem,
} from './deleteWords'
import { firstOf, isReviewer } from './useDeleteAccount'
import { FAILURE_LINE, useExportFile } from './useExportFile'
import styles from './DeleteAccount.module.css'

/** "Export your transactions first", with the export Settings, Data has. */
function ExportRow({ model }: { model: ExpenseModel }) {
  const { reading, failed, exportEverything } = useExportFile(model)
  const offline = model.exportAll !== undefined && model.savedMonths !== undefined
  return (
    <>
      <div className={styles.row}>
        <div>
          <p>{EXPORT_TITLE}</p>
          <p className={styles.muted}>{EXPORT_DETAIL}</p>
        </div>
        <button
          type="button"
          className={styles.button}
          aria-disabled={offline || reading !== null}
          onClick={() => {
            if (!offline && reading === null) exportEverything()
          }}
        >
          {EXPORT}
        </button>
      </div>
      {failed ? (
        <p role="alert" className={styles.exportFailed}>
          {FAILURE_LINE[failed]}
        </p>
      ) : null}
    </>
  )
}

/** A subscription cancelled already and still running: Apple won't charge, and the time left needs an account. */
function cancelledUntil(
  { entitlement }: Pick<Session, 'entitlement'>,
  now = Date.now(),
): string | null {
  const until = entitlement?.until
  if (!until || entitlement.renews !== false || entitlement.entitled !== true) return null
  // Keel's own free month runs out the same way, and is no subscription.
  if (entitlement.state === 'free_month' || entitlement.state === 'free') return null
  return Date.parse(until) > now ? until : null
}

/** What deleting means, and the trip that confirms it is the person. */
export function MainSheet({
  heading,
  left,
  session,
  model,
  first,
  pressed,
  problem,
  onConfirm,
  onCancel,
}: {
  heading: Heading
  left: LeftToThem | null
  session: Session
  model?: ExpenseModel | undefined
  first: { provider: Provider; email: string | null } | null
  pressed: boolean
  problem: DeleteProblem | null
  onConfirm: () => void
  onCancel: () => void
}) {
  const until = cancelledUntil(session)
  // A month that began leaves a note behind for a year; one that never began, or that the server could not read, none.
  const hadMonth = session.freeMonth !== undefined && session.freeMonth.state !== 'none'
  const points = [
    ...POINTS,
    ...(hadMonth && first ? [freeMonthPoint(first.provider)] : []),
    ...(left?.captureKey ? [SHORTCUT_POINT] : []),
  ]
  return (
    <>
      <Scrolling>
        <Title heading={heading}>{MAIN_TITLE}</Title>
        <ul id="delete-text" className={confirm.messageList}>
          {points.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
        {until ? (
          <div className={styles.box}>
            <p>{alreadyCancelled(until)}</p>
          </div>
        ) : null}
        {model ? <ExportRow model={model} /> : null}
      </Scrolling>
      <Confirming
        first={first}
        reviewer={isReviewer(session)}
        pressed={pressed}
        problem={problem}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    </>
  )
}

/** The last question, after the trip. The red button is off while the sheet still moves: it would land under the thumb. */
export function LastSheet({
  heading,
  left,
  manage,
  session,
  working,
  problem,
  onDelete,
  onCancel,
}: {
  heading: Heading
  left: LeftToThem | null
  manage: { open: () => void }
  session: Session
  working: boolean
  problem: DeleteProblem | null
  onDelete: () => void
  onCancel: () => void
}) {
  const provider = firstOf(session)?.provider ?? 'google'
  // Apple's reviewer had nothing to confirm with, and is not told they did.
  const confirmed = !isReviewer(session)
  const sheet = useRef<HTMLDivElement>(null)
  const still = useStandsStill(sheet)
  const off = working || !still
  return (
    <div ref={sheet}>
      <Title heading={heading}>{LAST_TITLE}</Title>
      <p id="delete-text" className={styles.lines}>
        {confirmed ? LAST_TEXT : LAST_TEXT_UNCONFIRMED}
      </p>
      {left?.renewing.length ? (
        <div className={styles.box}>
          <p>
            <strong>{STILL_RUNNING[0]}</strong> {STILL_RUNNING[1]}
          </p>
          <button type="button" className={styles.button} onClick={manage.open}>
            {MANAGE}
          </button>
        </div>
      ) : null}
      <Problems problem={problem} room={LAST_STEP} provider={provider} />
      <div className={`${confirm.actions} ${styles.foot}`}>
        <button type="button" className={confirm.cancel} aria-disabled={working} onClick={onCancel}>
          {CANCEL}
        </button>
        <button
          type="button"
          className={`${confirm.confirm} ${confirm.confirmDestructive}`}
          aria-disabled={off}
          onClick={() => {
            if (!off) onDelete()
          }}
        >
          {working ? DELETING : problem === 'unclear' ? TRY_AGAIN : DELETE_ACCOUNT}
        </button>
      </div>
    </div>
  )
}
