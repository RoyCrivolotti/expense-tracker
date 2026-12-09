import { useSyncExternalStore } from 'react'

let up = false
const listeners = new Set<() => void>()

function setCover(value: boolean): void {
  up = value
  for (const listener of listeners) listener()
}

/**
 * The opening screen is about to cover the app. Called while it renders, before the app does, so a
 * shell drawn in the same pass already reads it; it tells no one, since nothing may update while
 * another component renders. `raiseOpeningCover` tells them once the screen is in.
 */
export function markOpeningCoverUp(): void {
  up = true
}

/** The opening screen is over the app. */
export function raiseOpeningCover(): void {
  setCover(true)
}

/** The opening screen is going: its fade has started, or it has gone. */
export function lowerOpeningCover(): void {
  setCover(false)
}

/** True while the opening screen covers the app (`OpeningScreen`), until its fade starts. */
export function useOpeningCoverUp(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => up,
    () => false,
  )
}

/** Tests only. */
export function resetOpeningCoverForTests(): void {
  up = false
}
