import { lineKeyOf } from '#src/ui/charts/lineKeyOf.ts'
import { lineChips, type LineChip } from '../chipRows'
import { monthYear } from '../heroAxisText'
import { legendRows, withFromToday, type FromTodayRow, type LegendInput } from '../heroLegendState'

/** A line in the list of one year. */
export interface YearRow extends Omit<LineChip, 'ownEnd'> {
  /** "from Jul 2027", under the name of a line that starts after the chart does. */
  note: string | null
  /** "ended 2046", under a figure that is the line's last one. */
  ended: string | null
  /** "starts Jul 2027", in place of a figure. */
  status: string | null
}

/** When the plan from today starts, for a year before that; null once it has. */
function fromTodayStarts(
  fromToday: FromTodayRow | null,
  since: string | undefined,
  year: number,
): string | null {
  const first = fromToday?.line?.points?.[0]?.xIndex
  return first !== undefined && since !== undefined && first > year ? `starts ${monthYear(since)}` : null
}

/**
 * Every line in one year, in the order and with the figures of the chips above the chart, which are the card's too. A
 * line that has ended gives its last figure and when that was, on either axis; one that has not started says when it
 * does, as the card does, where a chip gives where the line will end. `input` has every line in it (`useAllLines`), and
 * `hiddenIds` says which of them the chart leaves out.
 */
export function yearRows(
  input: LegendInput,
  index: number,
  fromToday: FromTodayRow | null,
  openName: string,
  hiddenIds: ReadonlySet<number>,
  /** The check-in the plan from today starts at. */
  since: string | undefined,
): YearRow[] {
  const year = input.years[index] ?? 0
  const items = new Map(
    withFromToday(legendRows(input, index), fromToday, year).map((item) => [lineKeyOf(item), item] as const),
  )
  return lineChips(input, index, fromToday, openName).map(({ ownEnd, ...chip }) => {
    const item = items.get(chip.key)
    const status = chip.dotted ? fromTodayStarts(fromToday, since, year) : (item?.status ?? null)
    return {
      ...chip,
      hidden: hiddenIds.has(chip.key),
      valueCents: status === null ? chip.valueCents : null,
      note: status === null ? (item?.note ?? null) : null,
      ended: status === null ? ownEnd : null,
      status,
    }
  })
}
