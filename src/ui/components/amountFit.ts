/** The sizes the amount is drawn at, largest first (AmountField.module.css). */
export const AMOUNT_STEPS = ['large', 'medium', 'small', 'smaller', 'smallest'] as const
export type AmountStep = (typeof AMOUNT_STEPS)[number]

/**
 * Draws the amount at the largest size whose text fits the field, and returns it. Fit is measured, not guessed from
 * the number of characters: a narrow phone with large text holds fewer digits at each size, and a typed amount is
 * never shown cut. The smallest size is 16px, which still holds any amount on a 320px phone.
 */
export function fitAmount(
  line: HTMLElement,
  input: HTMLInputElement,
): AmountStep {
  for (const step of AMOUNT_STEPS) {
    line.dataset.size = step
    // WebKit counts the caret's two pixels past the text, so a field exactly as wide as its text scrolls by two.
    if (input.scrollWidth <= input.clientWidth + 2) return step
  }
  return 'smallest'
}
