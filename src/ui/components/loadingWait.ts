import { useLayoutEffect, useSyncExternalStore } from 'react'

let waiting = 0
const listeners = new Set<() => void>()

function setWaiting(count: number): void {
  waiting = count
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * Says the app is waiting (for access, for its data) for as long as the calling component is
 * mounted. The opening screen stays up while anything waits, so a wait never shows a screen of
 * its own and two waits in a row read as one. A layout effect, so the wait is counted before the
 * first paint rather than a frame after it.
 */
export function useLoadingWait(): void {
  useLayoutEffect(() => {
    setWaiting(waiting + 1)
    return () => setWaiting(waiting - 1)
  }, [])
}

/** True while any `useLoadingWait` is mounted. */
export function useAppWaiting(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => waiting > 0,
    () => false,
  )
}
