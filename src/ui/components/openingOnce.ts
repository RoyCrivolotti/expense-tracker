/**
 * How long the egg takes to settle into the nest, and so the least time the opening screen is up:
 * on a start that is ready at once this is the wait it adds. The one place it is set: the screen
 * hands it to the stylesheet as `--motion-logo-opening-brief`.
 */
export const OPENING_MS = 1200

/** Under reduced motion nothing moves, so the still mark holds only long enough not to flash. */
export const STILL_HOLD_MS = 600

let opened = false

/** True until the first opening screen of the page load has mounted. */
export function openingStillToPlay(): boolean {
  return !opened
}

export function markOpeningPlayed(): void {
  opened = true
}

/** Tests only: lets the next opening screen be the first of a page load again. */
export function resetOpeningForTests(): void {
  opened = false
}
