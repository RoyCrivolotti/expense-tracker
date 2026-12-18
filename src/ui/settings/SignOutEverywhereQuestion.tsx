import { ConfirmFrame } from '../components/ConfirmSheet'
import confirm from '../components/ConfirmSheet.module.css'
import { Notice } from '../components/Notice'
import { Presence } from '../components/Presence'
import { EXIT_MS } from '../hooks/motion'
import {
  CANCEL,
  EVERYWHERE_CAPTURE,
  EVERYWHERE_POINTS,
  EVERYWHERE_TITLE,
  SIGN_OUT_EVERYWHERE,
  STILL_SIGNED_IN_EVERYWHERE,
} from './sessionWords'

/**
 * The question before every session of the person is ended. It stays until the server has answered: a failure is said in
 * it, over the buttons, and nothing has changed then.
 */
export function SignOutEverywhereQuestion({
  capture,
  working,
  failed,
  onConfirm,
  onCancel,
}: {
  /** Whether a Shortcut may be sending the person's payments, which goes on after this. */
  capture: boolean
  working: boolean
  failed: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  const unlessWorking = (act: () => void) => () => {
    if (!working) act()
  }
  const points = capture ? [...EVERYWHERE_POINTS, EVERYWHERE_CAPTURE] : EVERYWHERE_POINTS
  return (
    <ConfirmFrame onCancel={unlessWorking(onCancel)} labelledBy="everywhere-title" describedBy="everywhere-points" long>
      <h2 id="everywhere-title" className={confirm.title}>
        {EVERYWHERE_TITLE}
      </h2>
      <ul id="everywhere-points" className={confirm.messageList}>
        {points.map((point) => (
          <li key={point}>{point}</li>
        ))}
      </ul>
      <div role="status">
        <Presence show={failed} exitMs={EXIT_MS.fold}>
          <Notice lines={[STILL_SIGNED_IN_EVERYWHERE]} />
        </Presence>
      </div>
      <div className={confirm.actions}>
        <button type="button" className={confirm.cancel} aria-disabled={working} onClick={unlessWorking(onCancel)}>
          {CANCEL}
        </button>
        <button
          type="button"
          className={`${confirm.confirm} ${confirm.confirmDestructive}`}
          aria-disabled={working}
          onClick={unlessWorking(onConfirm)}
        >
          {SIGN_OUT_EVERYWHERE}
        </button>
      </div>
    </ConfirmFrame>
  )
}
