import { chunked } from './chunked'

// Only a new person, or someone re-running setup, ever opens the box, so it stays out of the
// default build. The chunk is precached, so a cold offline start still has it.
const wizard = chunked(
  () => import('../onboarding/OnboardingWizard'),
  (m) => m.OnboardingWizard,
)

/**
 * The setup box. Once its chunk has arrived it is drawn directly, since a lazy component that has already loaded still
 * suspends for a tick, which would leave the empty Dashboard showing alone.
 */
export const ChunkedOnboardingWizard = wizard.Component

/**
 * Starts the download before anyone knows the box is needed. The app only learns that this is a first run when the
 * data arrives, and asking for the chunk then leaves the empty Dashboard on screen for the length of a round trip;
 * asking at start overlaps it with the data load. Someone who already has data gets it from the service worker's
 * cache, so it costs them nothing at start.
 */
export const prefetchOnboardingWizard = wizard.prefetch
