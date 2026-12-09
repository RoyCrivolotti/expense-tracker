import { useEffect, useState } from 'react'
import { localToday } from './reviewToday'

/** Milliseconds from `now` to just past this device's next midnight. */
export function untilMidnight(now: Date): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  return next.getTime() - now.getTime() + 1_000
}

/**
 * This device's calendar day, which moves on at midnight with the app left open. A timer may not fire on time in a
 * suspended Home Screen app, so the day is looked at again when the app comes back to the foreground too.
 */
export function useLocalToday(): string {
  const [today, setToday] = useState(localToday)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const look = () => {
      setToday(localToday())
      clearTimeout(timer)
      timer = setTimeout(look, untilMidnight(new Date()))
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') look()
    }
    look()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('pageshow', look)
    window.addEventListener('focus', look)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('pageshow', look)
      window.removeEventListener('focus', look)
    }
  }, [])
  return today
}
