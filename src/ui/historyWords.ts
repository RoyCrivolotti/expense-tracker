/** What a windowed model says about having no history, and the one reading that means the read is still on its way. */
export const HISTORY_WORDS = {
  loading:
    'Fetching your recurring charges. Until they arrive, the fixed and flexible figures use only the months loaded.',
  failed: "Couldn't fetch your recurring charges, so the figures here may be off.",
  offline: 'The fixed and flexible figures use only the months available offline.',
} as const

/**
 * What a card whose figures depend on the recurring charges says while they are being fetched, and once the fetch has
 * failed: what it shows is worked out from the months loaded, and the page's note is often screens away from the card.
 */
export const CHARGES_LINE = {
  fetching: 'Fetching your recurring charges. This may change in a moment…',
  failed: "Couldn't fetch your recurring charges. These figures may be off.",
} as const
