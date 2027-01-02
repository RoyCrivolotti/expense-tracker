import { useId } from 'react'
import type { CaptureKeyInfo } from '#src/data/captureKeysApi.ts'
import setupStyles from './CaptureSetupSetting.module.css'
import styles from './ConnectCard.module.css'

/** Asked because nothing but the person can tell that the phone another browser connected is this one. */
export function IsItThisOne({
  phone,
  onAnswer,
}: {
  phone: CaptureKeyInfo
  onAnswer: (
    keyId: string,
    isThis: boolean,
  ) => void
}) {
  const question = useId()
  return (
    <div role="group" aria-labelledby={question} className={styles.ask}>
      <p id={question}>
        <span className={styles.bank}>{phone.label}</span> is connected. Is it this one?
      </p>
      <span className={styles.answers}>
        <button type="button" className={setupStyles.copy} onClick={() => onAnswer(phone.keyId, true)}>
          Yes
        </button>
        <button type="button" className={setupStyles.copy} onClick={() => onAnswer(phone.keyId, false)}>
          No
        </button>
      </span>
    </div>
  )
}
