import { memo } from 'react'
import { Card } from '#src/ui/components/primitives.tsx'
import { LinearChart } from '#src/ui/charts/LinearChart.tsx'
import styles from '../goals.module.css'
import { ChartHint, ChartHowToRead } from './ChartHint'
import { ChartKeys } from './ChartKeys'
import { HeroTools } from './HeroTools'
import { LineChips } from './LineChips'
import { buysWithin } from './linePurchases'
import { MilestonePicker } from './MilestonePicker'
import { HeroReadoutAnnouncer } from './heroSheet/HeroReadoutParts'
import { ChartFooter, ChartHeader, HeroFootnote, PortfolioLegend } from './NetWorthChartParts'
import { chartKeyMarks, floatSideFor, projectionLabel, todayProp } from './netWorthChartProps'
import type { NetWorthChartProps } from './netWorthChartTypes'
import { useNetWorthChart, type NetWorthChartModel } from './useNetWorthChart'

/** The header, the line above the chart, and the chart, with its tools under it on a phone. */
function ChartPlot({ m, headerAside }: { m: NetWorthChartModel; headerAside: NetWorthChartProps['headerAside'] }) {
  const { env, placed, drawn, marks, readings, heroVariantProps, sheet, hint, title, yearList, listRef } = m
  const { isHero, todayIndex } = env
  const { chartSeries, fiChartMarker, startMarks, formatValue, valueTags } = marks
  const { lines: refLines, curves: refCurves, highlight: refHighlight, annotations } = marks.pick
  const { labels, years, yDomainMax } = drawn
  const open = isHero && env.narrow
  const tools = isHero ? (
    <HeroTools
      aside={headerAside}
      windows={placed.heroWindows}
      value={placed.heroWindow}
      onChange={placed.setHeroWindow}
      onOpenSheet={sheet.onOpenSheet}
    />
  ) : null
  return (
    <>
      <ChartHeader narrow={env.narrow} money={sheet.money} title={title} tools={open ? null : tools} />
      {m.chips ? <LineChips {...m.chips} onToggle={env.onToggleVisible} /> : null}
      <ChartHint hint={hint} isHero={isHero} />
      <LinearChart
        {...heroVariantProps}
        dockPast={yearList.row ? listRef : undefined}
        aboveTop={fiChartMarker}
        series={chartSeries}
        xLabels={labels}
        refLines={refLines}
        refCurves={refCurves}
        refHighlight={refHighlight}
        annotations={annotations}
        startMarks={startMarks}
        places={years.length}
        {...todayProp(todayIndex, placed.windowYears)}
        yDomainMax={yDomainMax}
        formatValue={formatValue}
        valueTags={valueTags}
        ariaLabel={projectionLabel(fiChartMarker)}
        tooltip={readings.tooltip}
      />
      {open ? tools : null}
      {yearList.row ? <div ref={listRef}>{yearList.row}</div> : null}
      <ChartHowToRead hint={hint} isHero={isHero} />
    </>
  )
}

/** Under the chart: the legend, the key to its marks, the milestone picker and the note. */
function ChartUnder({ m }: { m: NetWorthChartModel }) {
  const { env, activeIndex, placed, drawn, marks, readings, lifeEventMarkers, listRef } = m
  const { isHero, narrow, draft, nominalMode, onToggleVisible, legendStore, format } = env
  const { activeYear, legendWithFromToday, breakdowns, yearZeroHint, calendar } = readings
  const { pick } = marks
  return (
    <>
      {env.phone ? null : (
        <PortfolioLegend
          isHero={isHero}
          narrow={narrow}
          staticLegend={marks.staticLegend}
          legendItems={legendWithFromToday}
          chipsAbove={legendStore !== undefined}
          activeYear={activeYear}
          breakdowns={breakdowns}
          yearZeroHint={yearZeroHint}
          breakdownInTodaysMoney={nominalMode}
          floatSide={floatSideFor(activeIndex, drawn.years.length)}
          onToggle={onToggleVisible}
          calendar={calendar}
          listRef={listRef}
        />
      )}
      <ChartKeys {...chartKeyMarks(isHero, drawn.displayExtraSeries.length, lifeEventMarkers)} />
      <MilestonePicker
        available={pick.available}
        shown={pick.shown}
        onShown={pick.setShown}
        amounts={pick.amounts}
        picked={pick.picked}
        onPick={pick.setPicked}
        rows={pick.rows}
        nominalMode={nominalMode}
        format={format}
      />
      <HeroFootnote
        draft={draft}
        isHero={isHero}
        narrow={narrow}
        chipsAbove={legendStore !== undefined}
        breakdowns={breakdowns}
        yearZeroHint={yearZeroHint}
        breakdownInTodaysMoney={nominalMode}
        reserve={buysWithin(placed.lines, drawn.years, placed.calendarOrigin)}
      />
      {m.announcement !== null ? <HeroReadoutAnnouncer sentence={m.announcement} /> : null}
    </>
  )
}

function NetWorthChartImpl({
  activeId = null,
  dirty = false,
  variant = 'default',
  footer,
  footerBare = false,
  headerAside,
  extraSeries = [],
  nominalMode = false,
  ...rest
}: NetWorthChartProps) {
  const m = useNetWorthChart({ activeId, dirty, variant, extraSeries, nominalMode, ...rest })
  const under = (
    <>
      <ChartUnder m={m} />
      <ChartFooter footer={footer} bare={footerBare} />
    </>
  )
  // A phone opens on the figure and the chart, straight on the page; what is under them keeps its card.
  if (m.env.isHero && m.env.narrow)
    return (
      <section className={`${styles.chartCard} ${styles.heroChart} ${styles.heroOpen}`}>
        <ChartPlot m={m} headerAside={headerAside} />
        <Card>{under}</Card>
        {m.sheet.sheet}
        {m.yearList.sheet}
      </section>
    )
  return (
    <Card className={m.env.isHero ? `${styles.chartCard} ${styles.heroChart}` : styles.chartCard}>
      <ChartPlot m={m} headerAside={headerAside} />
      {under}
      {m.sheet.sheet}
      {m.yearList.sheet}
    </Card>
  )
}

export const NetWorthChart = memo(NetWorthChartImpl)
