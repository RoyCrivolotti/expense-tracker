/** What a windowed model says about having no history, and the one reading that means the read is still on its way. */
export const HISTORY_WORDS = {
  loading:
    'Reading the recurring charges. Until they arrive, the fixed and flexible figures use only the months loaded.',
  failed: "Couldn't read the recurring charges, so the fixed and flexible figures use only the months loaded.",
  offline: 'The fixed and flexible figures use only the months available offline.',
} as const

/**
 * What a card whose figures depend on the recurring charges says while they are being read: what it shows is worked out
 * from the months loaded until then, and the page's note is often screens away from the card.
 */
export const FETCHING_CHARGES = 'Fetching your recurring charges. This may change in a moment…'
