/**
 * What deleting one's account leaves for the rest of the page, kept out of the window's own chunk since the page needs it
 * before the window is there: what came back from the trip that confirms it is the person, and the screen that says the
 * account is gone. Both live as long as the page does, so a reload starts over.
 */
import { useSyncExternalStore, type ReactNode } from 'react'
import type { SignInProblem } from './signInWords'

/** Confirmed, or what went wrong on the way. */
export type ProofOutcome = { proved: true } | { proved: false; problem: SignInProblem }

let proof: ProofOutcome | null = null

/** Kept by the code that finishes the trip, before the app is drawn, for the window to open on. */
export function noteProof(outcome: ProofOutcome): void {
  proof = outcome
}

/** What came back, while the window has not opened on it. */
export const proofWaiting = (): ProofOutcome | null => proof

/** The window has opened on it. */
export function proofShown(): void {
  proof = null
}

/** Draws the screen, with the Keel mark the gate gives it. */
export type DeletedScreen = (mark: ReactNode) => ReactNode

let deleted: DeletedScreen | null = null
const listeners = new Set<() => void>()

/**
 * Shows `screen` in place of everything the gate would, until it is called with null. The account is gone by then and
 * every answer says so, which would otherwise close the app under the screen before it is read.
 */
export function showDeleted(screen: DeletedScreen | null): void {
  deleted = screen
  listeners.forEach((listener) => listener())
}

const listen = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const useDeleted = (): DeletedScreen | null => useSyncExternalStore(listen, () => deleted)
