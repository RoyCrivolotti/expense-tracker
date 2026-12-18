import { use } from 'react'
import type { TransactionSeed } from '../actions'
import { chunked, partsReady } from './chunked'

// What the form shows only for a captured payment, so it is not part of the form's own code.
export const cardQuestion = chunked(
  () => import('../capture/CardQuestion'),
  (m) => m.default,
)
export const sameBlock = chunked(
  () => import('../capture/SameBlock'),
  (m) => m.default,
)
export const seriesChoice = chunked(
  () => import('../capture/SeriesChoice'),
  (m) => m.default,
)
export const nameChoice = chunked(
  () => import('../capture/NameChoice'),
  (m) => m.default,
)
export const seedIntro = chunked(
  () => import('../capture/SeedIntro'),
  (m) => m.default,
)
export const seedNotes = chunked(
  () => import('../capture/SeedIntro'),
  (m) => m.SeedNotes,
)
export const cardBillBlock = chunked(
  () => import('../capture/CardBillBlock'),
  (m) => m.default,
)
export const muteWording = chunked(
  () => import('../capture/MuteWording'),
  (m) => m.default,
)

const PARTS = [cardQuestion, sameBlock, seriesChoice, nameChoice, seedIntro, seedNotes, cardBillBlock, muteWording]

/**
 * Waits, before the form is on screen, until a captured payment's form has all of these. One that did not come once
 * something was typed would leave a form that cannot be finished (a refused save asks "Same payment?"), and getting it
 * would take a reload, which throws away what was typed.
 */
export function useSeedParts(seed: TransactionSeed | undefined): void {
  const waiting = seed?.recommendationId === undefined ? null : partsReady(PARTS)
  if (waiting) use(waiting)
}
