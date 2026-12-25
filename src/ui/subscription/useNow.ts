import { useLayoutEffect, useSyncExternalStore } from 'react'

/** Often enough that a day that turns while the app stays open is seen within the hour. */
const TICK_MS = 60 * 60 * 1000

/**
 * One clock for every part of the subscription on screen, the Dashboard's card and the line on each tab as much as
 * Settings: two that kept a time each would say the same day in two tenses, one going to the other.
 */
let now = Date.now()
const readers = new Set<() => void>()
const tick = () => {
  now = Date.now()
  for (const reader of readers) reader()
}
const seen = () => {
  if (document.visibilityState === 'visible') tick()
}
let timer: ReturnType<typeof setInterval> | undefined

function subscribe(reader: () => void): () => void {
  readers.add(reader)
  if (readers.size === 1) {
    timer = setInterval(tick, TICK_MS)
    document.addEventListener('visibilitychange', seen)
    window.addEventListener('focus', tick)
  }
  return () => {
    readers.delete(reader)
    if (readers.size > 0) return
    clearInterval(timer)
    document.removeEventListener('visibilitychange', seen)
    window.removeEventListener('focus', tick)
  }
}

/**
 * The time the subscription's words are worked out at: every hour, each time the app is looked at again, and each time
 * one of its parts comes on screen, as Settings does when the person goes there; the parts already up read it too.
 */
export function useNow(): number {
  useLayoutEffect(tick, [])
  return useSyncExternalStore(subscribe, () => now)
}
