import { useCallback, useMemo, useState } from 'react'
import type { GoalScenario } from '#src/types.ts'
import { DRAFT_LINE, FROM_TODAY_LINE } from './hiddenLines'

/** What is open in the editor, as far as which lines the chart draws for it goes. */
interface Open {
  loadedId: number | null
  dirty: boolean
}

/**
 * Opening a scenario shows its line, and so does the end of its edits, whichever way they end (Discard, Save, put back
 * by hand, a refresh): until then its saved line may have been hidden from beside the edited one, and the two are one
 * line again. A flag left on it would take away the line the reader has just gone back to.
 */
function shownOnOpening(
  hidden: ReadonlySet<number>,
  before: Open,
  now: Open,
): ReadonlySet<number> {
  const opened = now.loadedId !== before.loadedId
  const editsEnded = before.dirty && !now.dirty
  const back = opened || editsEnded ? [DRAFT_LINE, now.loadedId ?? DRAFT_LINE] : []
  return back.some((key) => hidden.has(key)) ? new Set([...hidden].filter((key) => !back.includes(key))) : hidden
}

/**
 * Which lines are hidden on the chart, by hand from the chips above it, the list under it or the Scenarios list: the
 * one set all of them read and change, keyed as `hiddenLines` says. A line is forgotten with its scenario. The same set
 * comes back while nothing in it has gone, so what is keyed on it (the chart's lines) does not redo its work.
 */
export function useHiddenLines(
  scenarios: GoalScenario[],
  loaded: GoalScenario | null,
  dirty: boolean,
) {
  const [hidden, setHidden] = useState<ReadonlySet<number>>(() => new Set())
  const loadedId = loaded?.id ?? null
  const [open, setOpen] = useState<Open>({ loadedId, dirty })
  if (open.loadedId !== loadedId || open.dirty !== dirty) {
    setOpen({ loadedId, dirty })
    setHidden(shownOnOpening(hidden, open, { loadedId, dirty }))
  }
  const hiddenIds = useMemo(() => {
    const known = new Set([...scenarios.map((s) => s.id), DRAFT_LINE, FROM_TODAY_LINE])
    return [...hidden].every((id) => known.has(id)) ? hidden : new Set([...hidden].filter((id) => known.has(id)))
  }, [hidden, scenarios])
  const onToggleVisible = useCallback((id: number) => {
    setHidden((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])
  return { hiddenIds, onToggleVisible }
}
