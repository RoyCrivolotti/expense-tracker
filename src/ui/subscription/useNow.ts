import { useEffect, useState } from 'react'

/** Often enough that a day that turns while the app stays open is seen within the hour. */
const TICK_MS = 60 * 60 * 1000

/**
 * The time the subscription's words are worked out at: when the app opened, then every hour and each time it is looked at
 * again, since the free month's last week and the days before a removal are counted in days.
 */
export function useNow(): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const tick = () => setNow(Date.now())
    const seen = () => {
      if (document.visibilityState === 'visible') tick()
    }
    const timer = setInterval(tick, TICK_MS)
    document.addEventListener('visibilitychange', seen)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', seen)
    }
  }, [])
  return now
}
