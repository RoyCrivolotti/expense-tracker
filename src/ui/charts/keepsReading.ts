/**
 * Spread onto what is about the year pointed at but is not in the chart: a tap on it, or the focus going to it, does not
 * let go of that year as a tap anywhere else does.
 */
export const KEEPS_READING = { 'data-keeps-reading': '' } as const

export function keepsReading(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[data-keeps-reading]') !== null
}
