import { useEffect, useRef, useState } from 'react'
import { motionEnabled } from '../hooks/motion'
import { Logo } from './Logo'
import styles from './LogoButton.module.css'

/**
 * The mark in the header and the sidebar, as a button that plays its animation again. It only
 * animates: it goes nowhere, and a press while the mark is moving, or with motion turned down, does
 * nothing at all.
 *
 * Each mark keeps its own replay, because one of the two is always hidden and a hidden mark's
 * animation never ends.
 */
export function LogoButton({
  size,
  opening,
  onOpeningEnd,
}: {
  size: number
  opening: boolean
  onOpeningEnd: () => void
}) {
  const [replaying, setReplaying] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  // A mark hidden mid-replay (a phone turned on its side) cancels its animation instead of ending it.
  // React has no prop for that event, and without it the mark would refuse every press after.
  useEffect(() => {
    const element = button.current
    const cancelled = () => setReplaying(false)
    element?.addEventListener('animationcancel', cancelled)
    return () => element?.removeEventListener('animationcancel', cancelled)
  }, [])
  const press = () => {
    if (opening || replaying || !motionEnabled()) return
    setReplaying(true)
  }
  return (
    <button ref={button} type="button" className={styles.button} aria-label="Replay the logo animation" onClick={press}>
      <Logo
        size={size}
        opening={opening}
        onOpeningEnd={onOpeningEnd}
        replay={replaying}
        onReplayEnd={() => setReplaying(false)}
      />
    </button>
  )
}
