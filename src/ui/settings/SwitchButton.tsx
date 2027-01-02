import { useEffect, useRef } from 'react'
import styles from './CaptureSetupSetting.module.css'

/**
 * Swaps the shared shortcut for the steps by hand, or back. The button that was tapped leaves with its card, so the one
 * that takes it back has the focus when it arrives after a swap (`arrived`), and not when the screen opens on it.
 */
export function SwitchButton({ label, arrived, onSwitch }: { label: string; arrived: boolean; onSwitch: () => void }) {
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (arrived) button.current?.focus()
  }, [arrived])
  return (
    <button ref={button} type="button" className={styles.copy} onClick={onSwitch}>
      {label}
    </button>
  )
}
