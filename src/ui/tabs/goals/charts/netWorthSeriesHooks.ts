import { useMemo, useState } from 'react'
import type { GoalScenario } from '#src/types.ts'
import type { NewGoalScenario } from '#src/data/dataSource.ts'
import type { MoneyFormat, PlanFromToday } from '#src/engine/index.ts'
import { RETURN_BAND_SPREAD, formatPercent } from '#src/engine/index.ts'
import type { ChartSeries } from '#src/ui/charts/LinearChart.tsx'
import type { ValueTagSpec } from '#src/ui/charts/valueTags.ts'
import { formatMoneyShort } from '../chartTheme'
import { useMoneyFormat } from '#src/ui/hooks/moneyFormatContext.ts'
import { HERO_WINDOWS, clipToWindow, heroWindowsFor, insideWindow, type HeroWindowKey } from './heroWindow'
import { inkOn } from '../scenarioInk'
import { bandSeries, buildSeries, scenarioLines, type HeroAxis } from './heroSeries'

/**
 * Where the draft and the plan from today start on the axis, and the axis' first day where it is a
 * calendar. The plan from today is placed from the plan's own start: the restart's is its check-in.
 */
export function placesOnAxis(
  axis: HeroAxis,
  draft: NewGoalScenario,
  fromToday: PlanFromToday | null | undefined,
) {
  return {
    calendarOrigin: axis.calendar ? axis.origin : null,
    draftOffset: axis.offsetOf(draft.planStartDate),
    planOffset: axis.offsetOf(fromToday?.source.plan.planStartDate),
  }
}

/** The hero's window buttons: which years of the projection are drawn. */
export function useHeroWindow(
  isHero: boolean,
  horizonYears: number,
) {
  const [picked, setHeroWindow] = useState<HeroWindowKey>('all')
  const heroWindows = useMemo(() => heroWindowsFor(horizonYears), [horizonYears])
  // A window the horizon has since shrunk under falls back to All rather than sitting
  // selected-but-unlisted; picking it again once the horizon grows still works.
  const heroWindow = heroWindows.some((w) => w.value === picked) ? picked : 'all'
  const chosen = HERO_WINDOWS.find((w) => w.value === heroWindow)?.years ?? null
  return { heroWindow, setHeroWindow, heroWindows, windowYears: isHero ? chosen : null }
}

/** The draft at a return three points either side, on the hero and with its line only: a sensitivity to the return, not a range of likely outcomes. */
export function useBandSeries(
  shown: boolean,
  draft: NewGoalScenario,
  inflationRate: number,
  offsetYears: number,
): ChartSeries | null {
  return useMemo(
    () => (shown ? bandSeries(draft, offsetYears, inflationRate) : null),
    [shown, draft, inflationRate, offsetYears],
  )
}

/**
 * The inflation the plan is projected at. The monthly amount is euros as sent, so the real line
 * itself depends on the inflation it is brought back by: a previewed rate is a new projection,
 * not the saved one drawn higher.
 */
export function projectionAtPreview(
  nominalMode: boolean,
  viewInflation: number | null | undefined,
  savedInflation: number,
): { previewing: boolean; projectionRate: number } {
  const previewing = nominalMode && viewInflation != null && viewInflation !== savedInflation
  return { previewing, projectionRate: previewing ? viewInflation : savedInflation }
}

/**
 * The lines at the saved inflation while another rate is being previewed, cut at the window like
 * the lines drawn: the Nominal view holds its axis at the height the saved rate gives it, whatever
 * is previewed, so stepping the preview moves the plan against a scale that holds still.
 */
export function useSavedRateFloor(
  previewing: boolean,
  scenarios: GoalScenario[],
  draft: NewGoalScenario,
  activeId: number | null,
  dirty: boolean,
  savedInflation: number,
  hiddenIds: ReadonlySet<number> | undefined,
  windowYears: number | null,
  axis: HeroAxis,
): ChartSeries[] | null {
  const format = useMoneyFormat()
  return useMemo(() => {
    if (!previewing) return null
    const built = buildSeries(
      scenarioLines(scenarios, draft, activeId, dirty, savedInflation, axis, format, hiddenIds),
      savedInflation,
    )
    return clipToWindow(built.years, built.series, windowYears).series
  }, [previewing, scenarios, draft, activeId, dirty, savedInflation, hiddenIds, windowYears, axis, format])
}

/** Everything drawn, cut at the window in one go so the axis fits what is left. */
export function useWindowedSeries(
  full: { years: number[]; series: ChartSeries[] },
  band: ChartSeries | null,
  extra: ChartSeries[],
  windowYears: number | null,
) {
  return useMemo(() => {
    const bandList = band ? [band] : []
    const cut = clipToWindow(full.years, [...full.series, ...bandList, ...extra], windowYears)
    const n = full.series.length
    return {
      years: cut.years,
      series: cut.series.slice(0, n),
      band: band ? (cut.series[n] ?? null) : null,
      extra: cut.series.slice(n + bandList.length),
    }
  }, [full, band, extra, windowYears])
}

export function useLifeEventMarkers(
  shown: boolean,
  draft: NewGoalScenario,
  windowYears: number | null,
  offsetYears: number,
) {
  return useMemo(() => {
    if (!shown) return []
    return (draft.lifeEvents ?? [])
      .filter((ev) => ev.year >= 1 && ev.year <= draft.horizonYears && insideWindow(offsetYears + ev.year, windowYears))
      .map((ev) => ({
        yearIndex: offsetYears + ev.year,
        label: ev.label,
        amountCents: ev.amountCents,
        ...(offsetYears > 0 ? { year: ev.year } : {}),
      }))
  }, [shown, draft.lifeEvents, draft.horizonYears, windowYears, offsetYears])
}

/**
 * The FI number for the draft, hero only, and only when spend and rate make sense. It is in the draft's
 * own euros, so a draft that starts after the axis' origin has it brought back to the origin's.
 */
export function useFiTarget(
  isHero: boolean,
  draft: NewGoalScenario,
  offsetYears: number,
  inflationRate: number,
): number | null {
  return useMemo(() => {
    if (!isHero || draft.annualSpendCents <= 0 || draft.safeWithdrawalRate <= 0) return null
    const own = draft.annualSpendCents / draft.safeWithdrawalRate
    return Math.round(offsetYears > 0 ? own / Math.pow(1 + inflationRate, offsetYears) : own)
  }, [isHero, draft.annualSpendCents, draft.safeWithdrawalRate, offsetYears, inflationRate])
}

/**
 * The wide hero tags each line's value in a chip beside its dot (and the band's over and under
 * values), to two decimals in millions: the chips above the chart are what names the lines, so the
 * chart itself only has to say how much. Absent where the chips are not above it.
 */
export function useValueTags(
  on: boolean,
  expectedRealReturn: number,
  format: MoneyFormat,
): ValueTagSpec | undefined {
  return useMemo(
    () =>
      on
        ? {
            format: (cents: number) => formatMoneyShort(cents, format),
            textOn: inkOn,
            bandLabels: {
              lo: formatPercent(Math.max(0, expectedRealReturn - RETURN_BAND_SPREAD), format),
              hi: formatPercent(expectedRealReturn + RETURN_BAND_SPREAD, format),
            },
          }
        : undefined,
    [on, expectedRealReturn, format],
  )
}
