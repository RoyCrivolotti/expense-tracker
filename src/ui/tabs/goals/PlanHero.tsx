import { useMemo, useState, type ReactNode } from 'react'
import type { GoalScenario, Milestone, WealthAccount, WealthCheckin } from '#src/types.ts'
import { checkinInvestedCents, yearOffsetFromDate, type PlanFromToday } from '#src/engine/index.ts'
import type { ChartSeries } from '#src/ui/charts/LinearChart.tsx'
import { SegmentedControl } from '#src/ui/components/SegmentedControl.tsx'
import { todayIso } from '#src/ui/components/transactionFormState.ts'
import { NetWorthChart } from './charts/NetWorthChart'
import { heroAxis } from './charts/heroSeries'
import { TwoMoneys } from './TwoMoneys'
import { createHeroLegendStore, type HeroLegendStore } from './charts/heroLegendStore'
import { ScenarioChips } from './desktop/ScenarioChips'
import { GoalsNarrative } from './GoalsNarrative'
import { NominalPreview } from './NominalPreview'
import { PortfolioShortfallNote } from './PortfolioShortfallNote'
import { useGoalsNarrow } from './useGoalsNarrow'
import { PlanStrip } from './desktop/PlanStrip'
import type { ScenarioEditor } from './useScenarioEditor'
import progressStyles from './progress.module.css'

export type DisplayMode = 'nominal' | 'purchasing-power'

const DISPLAY_MODE_OPTIONS: { value: DisplayMode; label: string }[] = [
  { value: 'nominal', label: 'Nominal' },
  { value: 'purchasing-power', label: 'Purchasing power' },
]

/** How the hero chart's values are shown, and the inflation the Nominal view is being tried at. */
export interface ValueDisplay {
  mode: DisplayMode
  onModeChange: (mode: DisplayMode) => void
  /** The saved rate from Assumptions. */
  assumedInflation: number
  /** The rate being tried if not the saved one; null while it follows the saved rate. */
  preview: number | null
  onPreview: (rate: number | null) => void
  /** Takes the reader to where the rate is set; absent when they cannot change it. */
  onOpenSetting: (() => void) | undefined
}

interface PlanHeroProps {
  scenarios: GoalScenario[]
  editor: ScenarioEditor
  milestones: Milestone[]
  checkins: WealthCheckin[]
  accounts: WealthAccount[]
  /** The plan restarted from the latest check-in, drawn beside the saved one. */
  fromToday: PlanFromToday | null
  display: ValueDisplay
  /** A wide screen's scenario chips, above the chart, read the lines from here. A phone has its own, in the card. */
  legendStore?: HeroLegendStore | undefined
  /** The session can save, so a phone's chip of an edited scenario says Edited, as the Save beside it does. */
  canSave?: boolean
}

/**
 * Actual invested values from check-ins, as points on the hero chart: placed from the chart's origin,
 * the earliest start of any scenario, and shown while a scenario with a start is loaded.
 */
function useCheckinSeries(
  activeScenario: GoalScenario | null,
  origin: string | null,
  checkins: WealthCheckin[],
  accounts: WealthAccount[],
): ChartSeries | null {
  return useMemo<ChartSeries | null>(() => {
    if (!activeScenario?.planStartDate || !origin) return null
    const points = checkins
      .map((c) => {
        const offset = yearOffsetFromDate(origin, c.checkinDate)
        if (offset === null) return null
        const value = checkinInvestedCents(c, accounts)
        return { xIndex: offset, value }
      })
      .filter((p): p is NonNullable<typeof p> => p !== null)
    if (points.length === 0) return null
    // Neutral, not a scenario's colour: amber was Path C's, and nothing said what the dots were.
    return { id: 'actuals-overlay', color: 'var(--color-text)', values: [], kind: 'scatter', points }
  }, [activeScenario, origin, checkins, accounts])
}

/** Where today is on the chart's axis, while a scenario with a start is loaded and today is on or after the axis' origin. */
function useHeroTodayIndex(
  activeScenario: GoalScenario | null,
  origin: string | null,
): number | undefined {
  return useMemo(() => {
    if (!activeScenario?.planStartDate || !origin) return undefined
    const offset = yearOffsetFromDate(origin, todayIso())
    return offset !== null && offset >= 0 ? offset : undefined
  }, [activeScenario, origin])
}

/**
 * A phone's scenario chips: in the chart's card, between its title and the chart, reading the lines as a wide screen's
 * do. Nothing on a wide screen, whose chips are above the card (ScenarioBar).
 */
function usePhoneChips(
  narrow: boolean,
  scenarios: GoalScenario[],
  editor: ScenarioEditor,
  canSave: boolean,
): { legend: HeroLegendStore | undefined; chips: ReactNode } {
  const [legend] = useState(createHeroLegendStore)
  if (!narrow) return { legend: undefined, chips: null }
  return {
    legend,
    chips: (
      <ScenarioChips
        scenarios={scenarios}
        activeId={editor.activeId}
        dirty={editor.dirty && canSave}
        draftName={editor.draft.name}
        showDraft={editor.activeId === null || scenarios.length === 0}
        onSelect={editor.onSelectScenario}
        onSelectDraft={editor.onSelectEditing}
        legend={legend}
        onToggleVisible={undefined}
        layout="phone"
      />
    ),
  }
}

/** The projection of every scenario, with the draft's narrative and the value display under it. */
export function PlanHero({
  scenarios,
  editor,
  milestones,
  checkins,
  accounts,
  fromToday,
  display,
  legendStore,
  canSave = false,
}: PlanHeroProps) {
  const { activeScenario, deferredDraft } = editor
  // The chart's axis starts on the earliest start of any scenario, so the check-ins and today are
  // placed from there: where every scenario starts on one day that is the loaded scenario's start.
  const origin = useMemo(() => heroAxis(scenarios, deferredDraft).origin, [scenarios, deferredDraft])

  const checkinExtraSeries = useCheckinSeries(activeScenario, origin, checkins, accounts)

  // A new array or element on every render would make the memoised chart redraw each time the
  // editor's state changes (the discard question, a save in flight), none of which it draws.
  const extraSeries = useMemo(() => (checkinExtraSeries ? [checkinExtraSeries] : []), [checkinExtraSeries])
  const { mode, onModeChange, assumedInflation, preview, onPreview, onOpenSetting } = display
  const narrow = useGoalsNarrow()
  const phone = usePhoneChips(narrow, scenarios, editor, canSave)
  const displaySwitch = useMemo(
    () => (
      <SegmentedControl
        options={DISPLAY_MODE_OPTIONS}
        value={mode}
        onChange={onModeChange}
        ariaLabel="Value display mode"
        layout="compact"
      />
    ),
    [mode, onModeChange],
  )
  // A phone has the summary box with the display switch under it. A wide screen has the net worth
  // in the levers bar, so what is left to say (FI, the next milestone) is a line, and the switch
  // is in the card's header beside the window buttons.
  const footer = useMemo(() => {
    const nominalPreview =
      mode === 'nominal' ? (
        <NominalPreview
          saved={assumedInflation}
          preview={preview}
          onPreview={onPreview}
          onOpenAssumptions={onOpenSetting}
          planStartDate={deferredDraft.planStartDate}
        />
      ) : null
    const twoMoneys =
      mode === 'nominal' ? null : <TwoMoneys chartStart={origin} draftStart={deferredDraft.planStartDate} />
    return narrow ? (
      <div>
        {twoMoneys}
        <PortfolioShortfallNote draft={deferredDraft} />
        <div>
          <GoalsNarrative draft={deferredDraft} milestones={milestones} compact />
        </div>
        <div className={progressStyles.displayModeRow}>{displaySwitch}</div>
        {nominalPreview}
      </div>
    ) : (
      <>
        {twoMoneys}
        <PortfolioShortfallNote draft={deferredDraft} />
        <PlanStrip draft={deferredDraft} milestones={milestones} />
        {nominalPreview}
      </>
    )
  }, [
    narrow,
    deferredDraft,
    milestones,
    displaySwitch,
    mode,
    assumedInflation,
    preview,
    onPreview,
    onOpenSetting,
    origin,
  ])

  const heroTodayIndex = useHeroTodayIndex(activeScenario, origin)

  return (
    <NetWorthChart
      scenarios={scenarios}
      hiddenIds={editor.hiddenIds}
      onToggleVisible={editor.onToggleVisible}
      draft={deferredDraft}
      milestones={milestones}
      activeId={editor.activeId}
      dirty={editor.dirty}
      variant="hero"
      footer={footer}
      footerBare={!narrow}
      {...(narrow ? {} : { headerAside: displaySwitch })}
      displaySwitch={displaySwitch}
      extraSeries={extraSeries}
      fromToday={fromToday}
      legendStore={phone.legend ?? legendStore}
      aboveChart={phone.chips}
      nominalMode={display.mode === 'nominal'}
      viewInflation={display.preview}
      {...(heroTodayIndex !== undefined ? { todayIndex: heroTodayIndex } : {})}
    />
  )
}
