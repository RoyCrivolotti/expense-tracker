/**
 * The style properties screen tests may read; the cut-down stylesheets keep exactly what decides
 * them (see vitestStylesheets.mjs). Testing-library, user-event and jest-dom read `display`
 * (`none` hides an element, `inline` changes the spaces in an accessible name), `visibility`,
 * `pointer-events` and `opacity` (`toBeVisible`). The app's scroll and sticky-header code reads
 * the rest, through `getComputedStyle`, while the screens under test run.
 */
export const KEPT_PROPERTIES = [
  'display',
  'visibility',
  'pointer-events',
  'opacity',
  'position',
  'top',
  'bottom',
  'row-gap',
  'scroll-padding-top',
]

/**
 * Shorthands and older names that can set one of the kept properties. Their declarations stay
 * too, so a kept property comes out the same whichever way the stylesheet wrote it. They are not
 * readable themselves: they also set properties that are dropped.
 */
export const KEPT_SETTERS = [
  'all',
  'inset',
  'inset-block',
  'inset-block-start',
  'inset-block-end',
  'gap',
  'grid-gap',
  'grid-row-gap',
  'scroll-padding',
  'scroll-padding-block',
  'scroll-padding-block-start',
]
