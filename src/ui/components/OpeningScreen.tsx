import { useCallback, useEffect, useLayoutEffect, useState, type CSSProperties } from 'react'
import { EXIT_MS, exitVars, motionEnabled } from '../hooks/motion'
import { lowerOpeningCover, markOpeningCoverUp, raiseOpeningCover } from '../hooks/openingCover'
import { useExit } from '../hooks/usePresence'
import { Logo } from './Logo'
import { Presence } from './Presence'
import { useAppWaiting } from './loadingWait'
import { markOpeningPlayed, OPENING_MS, openingStillToPlay, STILL_HOLD_MS } from './openingOnce'
import styles from './OpeningScreen.module.css'

/**
 * The mark, centred on a plain screen, from the app's first frame until it is ready. The first time
 * in a page load the egg settles into the nest, and the screen stays at least until it has: an app
 * that is ready at once costs the person that long and no more. It also stays for as long as the app
 * is waiting (`useLoadingWait`), then fades into the app. A wait later in the page's life shows the
 * mark still.
 */
export function OpeningScreen() {
  const waiting = useAppWaiting()
  const [first] = useState(openingStillToPlay)
  const [settled, setSettled] = useState(!first)
  useEffect(markOpeningPlayed, [])
  const settle = useCallback(() => setSettled(true), [])
  return (
    <Presence show={!settled || waiting} exitMs={EXIT_MS.fade}>
      <OpeningView opening={first && !settled} onSettled={settle} />
    </Presence>
  )
}

/**
 * The egg starts to move only once the screen has been painted: two frames after the mount, the
 * first runs before a paint and the second after one. An installed app on an iPhone runs the page
 * while it is still hidden behind the launch, and an animation started with the page is over before
 * anyone sees it.
 */
function OpeningView({ opening, onSettled }: { opening: boolean; onSettled: () => void }) {
  const { leaving, exitMs } = useExit()
  // Decided once: the view that played the opening stays that view while it leaves.
  const [first] = useState(opening)
  useState(markOpeningCoverUp)
  // Down as the fade starts: the header's opening begins with its egg not yet there, so it starts
  // under the fade, where an egg waiting at rest would show through and then vanish.
  useLayoutEffect(() => {
    if (leaving) return
    raiseOpeningCover()
    return lowerOpeningCover
  }, [leaving])
  const centre = useSteadyCentre()
  const [painted, setPainted] = useState(false)
  useEffect(() => {
    if (!first) return
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setPainted(true))
    })
    return () => cancelAnimationFrame(frame)
  }, [first])
  useEffect(() => {
    if (!painted) return
    const timer = setTimeout(onSettled, motionEnabled() ? OPENING_MS : STILL_HOLD_MS)
    return () => clearTimeout(timer)
  }, [painted, onSettled])

  const moving = first && motionEnabled()
  const className = [styles.screen, first ? '' : styles.later, leaving ? styles.leaving : ''].filter(Boolean).join(' ')
  return (
    <div
      className={className}
      style={
        {
          ...exitVars(leaving, exitMs),
          '--opening-centre': `${centre}px`,
          '--motion-logo-opening-brief': `${OPENING_MS}ms`,
        } as CSSProperties
      }
      aria-hidden
      inert={leaving}
    >
      <div className={styles.brand}>
        <Logo size={112} poised={moving && !painted} brief={moving && painted} />
        <span className={styles.name}>Keel</span>
      </div>
    </div>
  )
}

/**
 * Where the middle of the screen is, measured when the view mounts and kept. An installed app on
 * an iPhone starts with a viewport cut short at the bottom and gets the whole screen once the app
 * is drawn, so a mark centred on the viewport dropped by half the difference mid-opening. Turning
 * the phone is the one change it follows.
 */
function useSteadyCentre(): number {
  const [centre, setCentre] = useState(() => window.innerHeight / 2)
  useEffect(() => {
    let wide = window.innerWidth > window.innerHeight
    // Read on the resize itself: the orientation event can come before the viewport has turned.
    const resized = () => {
      const nowWide = window.innerWidth > window.innerHeight
      if (nowWide === wide) return
      wide = nowWide
      setCentre(window.innerHeight / 2)
    }
    window.addEventListener('resize', resized)
    return () => window.removeEventListener('resize', resized)
  }, [])
  return centre
}
