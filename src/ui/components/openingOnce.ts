/** How long the egg takes to settle into the nest. Must equal `--motion-logo-opening-brief` in theme.css. */
export const OPENING_MS = 600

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
