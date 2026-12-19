import { chunked } from '#src/ui/components/chunked.ts'

/**
 * The spread card, in its own chunk: the replay and its draws are only needed when the card is on the page, and the page
 * opens without waiting for them. On a phone the card is only mounted when its chip is chosen, and a tap that has to wait
 * for the code swaps a short placeholder for a tall card, which Safari shows as the page jumping, so it is prefetched.
 */
export const spreadChart = chunked(
  () => import('./SpreadChart'),
  (m) => m.SpreadChart,
)
