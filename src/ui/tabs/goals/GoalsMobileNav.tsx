import { useRef } from 'react'
import { SegmentedControl } from '#src/ui/components/SegmentedControl.tsx'
import { isStuck } from '#src/ui/hooks/stickyScroll.ts'
import { GOALS_NAV_ID } from './goalsAnchors'
import { landOnAdjustControls } from './scrollToAdjustSection'
import { scrollToGoalsContent } from './scrollToGoalsContent'
import { GOALS_VIEW_TABS, optionsFrom, type GoalsMobileView } from './goalsView'
import type { GoalsScrollMemory } from './useGoalsScrollMemory'
import { usePinnedScrollPadding } from './usePinnedScrollPadding'
import styles from './goals.module.css'

const OPTIONS = optionsFrom<GoalsMobileView>({
  chart: 'Chart',
  progress: 'Progress',
  adjust: 'Scenarios',
  assumptions: 'Assumptions',
})

interface GoalsMobileNavProps {
  value: GoalsMobileView
  onChange: (next: GoalsMobileView) => void
  /** Where the views were left, kept by the tab so a link that skips this row is remembered too. */
  memory: GoalsScrollMemory
}

/**
 * The one switcher for the Goals views on a phone, stuck under the app header so it is in
 * reach however far down a view has been scrolled.
 *
 * Tapping a segment from down the page brings that view's content to the top, under the row,
 * rather than leaving the scroll position wherever the old view's offset falls in the new
 * one, and a view that has been left comes back to where it was left. Tapping the segment
 * already selected goes to the top of its content, which is the usual way to say "back to the
 * top" on a phone.
 */
export function GoalsMobileNav({ value, onChange, memory }: GoalsMobileNavProps) {
  const row = useRef<HTMLDivElement>(null)
  usePinnedScrollPadding(value)

  const select = (next: GoalsMobileView) => {
    // Stuck: the row has been carried down to its sticky top, so a tap near the top of the page
    // has nothing above the row to scroll back to and must not nudge.
    const stuck = isStuck(row.current)
    onChange(next)
    if (next === value) {
      if (stuck) scrollToGoalsContent('smooth')
      return
    }
    if (memory.recall(next)) return
    if (next === 'adjust') {
      // Opening Scenarios for the first time is a request for the controls, wherever the page was.
      landOnAdjustControls()
    } else if (stuck) {
      scrollToGoalsContent('auto')
    }
  }

  return (
    <div ref={row} id={GOALS_NAV_ID} className={`${styles.nav} ${styles.fadeBelow}`}>
      <SegmentedControl
        options={OPTIONS}
        value={value}
        onChange={select}
        ariaLabel="Goals view"
        layout="bar"
        size="tall"
        tabs={GOALS_VIEW_TABS}
      />
    </div>
  )
}
