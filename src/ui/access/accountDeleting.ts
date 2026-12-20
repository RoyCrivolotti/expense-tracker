/**
 * What deleting one's account leaves for the rest of the page, kept out of the window's own chunk since the page needs it
 * before the window is there: what came back from the trip that confirms it is the person. It lives as long as the page
 * does, so a reload starts over.
 */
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
