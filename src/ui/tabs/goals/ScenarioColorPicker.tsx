import type { GoalScenario } from '#src/types.ts'
import type { NewGoalScenario } from '#src/data/dataSource.ts'
import { ColorSwatchPicker } from '#src/ui/components/ColorSwatchPicker.tsx'
import { scenarioPreset } from './scenarioInk'
import styles from './goals.module.css'

/** A scenario's own colour. The plan is drawn in orange whatever is picked, so there it says when the pick is used. */
export function ScenarioColorPicker({
  draft,
  loaded,
  onPatch,
}: {
  draft: NewGoalScenario
  /** The saved scenario the draft edits; null for a draft of its own. */
  loaded: GoalScenario | null
  onPatch: (patch: Partial<NewGoalScenario>) => void
}) {
  return (
    <div>
      <ColorSwatchPicker
        color={draft.color}
        onChange={(color) => onPatch({ color })}
        label="Scenario color"
        shownAs={scenarioPreset}
      />
      {loaded?.isActive ? (
        <p className={styles.planColorHint}>Your plan is drawn in orange. It has this color when it is not the plan.</p>
      ) : null}
    </div>
  )
}
