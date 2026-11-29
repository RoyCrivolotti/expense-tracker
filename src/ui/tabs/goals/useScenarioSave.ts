import { useCallback, useRef, useState } from 'react'
import type { GoalScenario } from '#src/types.ts'
import type { NewGoalScenario } from '#src/data/dataSource.ts'
import type { ExpenseActions } from '#src/ui/actions.ts'
import { useToast } from '#src/ui/hooks/useToast.ts'
import { openFormCount } from './openForms'
import { editedPatch } from './scenarioDraft'

/**
 * Writes what was edited in the draft to the scenario it was loaded from (not the whole draft,
 * which would write back what another device has saved since), and says so. One write at a time: a
 * second Save, or a Discard, while one is in flight leaves the editor showing something other
 * than what the server holds. A failed write is not caught here, so the global failure toast
 * reports it and the buttons come back.
 */
export function useScenarioSave(
  actions: ExpenseActions | undefined,
  activeId: number | null,
  draft: NewGoalScenario,
  name: string,
  /** The scenario as saved now, which the edits are measured against. */
  saved: GoalScenario | null,
): { save: () => void; saving: boolean } {
  const { showToast } = useToast()
  const [saving, setSaving] = useState(false)
  // State updates after the next render, which a quick double tap can beat.
  const inFlight = useRef(false)

  const save = useCallback(() => {
    if (!actions || activeId == null || inFlight.current) return
    inFlight.current = true
    setSaving(true)
    void actions
      .updateScenario(activeId, saved ? editedPatch(draft, saved) : draft)
      .then(() => {
        // A change or an event still open to add is not in the draft that was written.
        const open = openFormCount() > 0
        showToast(
          open ? `Saved ${name}. What you are still adding or editing is not in it yet.` : `Saved ${name}`,
          'success',
        )
      })
      .finally(() => {
        inFlight.current = false
        setSaving(false)
      })
  }, [actions, activeId, draft, name, saved, showToast])

  return { save, saving }
}
