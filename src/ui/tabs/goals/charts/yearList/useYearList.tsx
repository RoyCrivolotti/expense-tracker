import { useCallback, useState, type ReactNode } from 'react'
import { PresenceValue } from '#src/ui/components/Presence.tsx'
import { EXIT_MS } from '#src/ui/hooks/motion.ts'
import { axisYearName } from '../heroLegendState'
import type { useHeroReadings } from '../heroReadings'
import type { ChartEnv } from '../netWorthChartTypes'
import type { Placed } from '../useNetWorthLines'
import { YearListRow } from './YearListRow'
import { YearListSheet } from './YearListSheet'

type Readings = Pick<
  ReturnType<typeof useHeroReadings>,
  'activeYear' | 'legendWithFromToday' | 'chipRestIndex' | 'sheetReading'
>

/**
 * A phone's way to the whole list of a year: the row under the chart, and the sheet it opens on the year pressed, or on
 * the one the chips read. No row anywhere else, where the list itself is under the chart; a sheet left open as a large
 * phone turns on its side, which gives it the wide layout, stays open on its year.
 */
export function useYearList(
  env: ChartEnv,
  placed: Placed,
  readings: Readings,
  activeIndex: number | null,
  openName: string,
  money: string,
): { row: ReactNode; sheet: ReactNode } {
  const [openAt, setOpenAt] = useState<number | null>(null)
  const close = useCallback(() => setOpenAt(null), [])
  const { activeYear, legendWithFromToday, chipRestIndex, sheetReading } = readings
  const { years, calendarOrigin } = sheetReading
  return {
    row: env.phone ? (
      <YearListRow
        year={activeYear === null ? null : axisYearName(activeYear, calendarOrigin)}
        widestYear={axisYearName(years.at(-1) ?? 0, calendarOrigin)}
        count={legendWithFromToday.length}
        onOpen={() => setOpenAt(activeIndex ?? chipRestIndex)}
      />
    ) : null,
    sheet: (
      <PresenceValue value={openAt} exitMs={EXIT_MS.sheet}>
        {(index) => (
          <YearListSheet
            env={env}
            placed={placed}
            index={index}
            openName={openName}
            money={money}
            onStep={setOpenAt}
            onClose={close}
          />
        )}
      </PresenceValue>
    ),
  }
}
