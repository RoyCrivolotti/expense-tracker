import type { LiveLegendItem } from './LiveLegend'

/** What hiding the row's line is keyed on; none for a line that cannot be hidden. */
export function lineKeyOf(item: Pick<LiveLegendItem, 'scenarioId' | 'lineKey'>): number | undefined {
  return item.lineKey ?? item.scenarioId
}
