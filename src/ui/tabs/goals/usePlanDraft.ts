import { useMemo } from 'react'
import { drawnDraft } from './scenarioInk'

/** The draft as the charts draw it (`drawnDraft`), kept the same object while nothing it depends on changes. */
export function usePlanDraft<T extends { color: string }>(
  draft: T,
  scenarios: readonly { id: number; isActive: boolean }[],
  activeId: number | null,
): T {
  return useMemo(() => drawnDraft(draft, scenarios, activeId), [draft, scenarios, activeId])
}
