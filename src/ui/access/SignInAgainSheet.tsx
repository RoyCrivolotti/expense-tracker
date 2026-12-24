import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Modal } from '../components/Modal'
import { appFontIsHere } from '../hooks/appFont'
import { FOCUSABLE } from '../hooks/useFocusTrap'
import { SIGN_IN_AGAIN } from './signInEnded'
import { SignInPanel } from './SignInPanel'
import { useStandsStill } from './useStandsStill'
import { AGAIN_LOSES_FORM, AGAIN_WHY, NOT_NOW, type SignInProblem } from './signInWords'
import styles from './SignInScreen.module.css'

/** Hands the keyboard back to the form under the sheet. The notice that had it, whose button opened the sheet, is gone. */
function useFocusUnder(): void {
  useEffect(
    () => () => {
      if (document.activeElement !== document.body) return
      const under = [...document.querySelectorAll('[aria-modal="true"]')].at(-1)
      under?.querySelector<HTMLElement>(FOCUSABLE)?.focus({ preventScroll: true })
    },
    [],
  )
}

/**
 * Signs in again over the app, which stays as it is under it: open on the saved copy, or on a form that could not be
 * saved. Nothing navigates until a button is pressed and the server has answered. It has the sign-in screen's own
 * buttons and lines, so what holds for those holds here.
 */
export function SignInAgainSheet({
  formOpen,
  onCopy,
  problem,
  onClose,
}: {
  /** A form was open when the sheet was asked for, and the trip to the provider will lose what was typed in it. */
  formOpen: boolean
  /** It was opened over a saved copy, which it then says. After a change that could not be saved the data is the server's. */
  onCopy: boolean
  problem: SignInProblem | null
  onClose: () => void
}) {
  const [inAppFont] = useState(appFontIsHere)
  const panel = useRef<HTMLDivElement>(null)
  const still = useStandsStill(panel)
  useFocusUnder()
  return createPortal(
    <div className={styles.overAll}>
      <Modal title={SIGN_IN_AGAIN} subtitle={onCopy ? AGAIN_WHY : undefined} onClose={onClose} overAll>
        <div ref={panel} className={inAppFont ? styles.sheet : `${styles.sheet} ${styles.deviceFont}`}>
          {formOpen ? <p className={styles.loses}>{AGAIN_LOSES_FORM}</p> : null}
          <SignInPanel problem={problem} held={!still} />
          <button type="button" className={styles.notNow} onClick={onClose}>
            {NOT_NOW}
          </button>
        </div>
      </Modal>
    </div>,
    document.body,
  )
}
