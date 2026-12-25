import { useMemo } from 'react'
import type { ExpenseDataset } from '#src/types.ts'
import type { NewGoalScenario } from '#src/data/dataSource.ts'
import { checkinInvestedCents } from '#src/engine/index.ts'
import type { StartLater } from './StartLaterSheet'

/** What the "Start a copy later…" sheet reads from the editor: the draft as it is drawn (the copy takes a colour of its own), every check-in's invested total, and the create path. */
export function useStartLater(
  dataset: ExpenseDataset,
  draft: NewGoalScenario,
  create: (input: NewGoalScenario) => Promise<void>,
): StartLater {
  const { wealthCheckins, wealthAccounts, goalScenarios } = dataset
  const checkins = useMemo(
    () => wealthCheckins.map((c) => ({ investedCents: checkinInvestedCents(c, wealthAccounts), date: c.checkinDate })),
    [wealthCheckins, wealthAccounts],
  )
  return useMemo(
    () => ({
      source: draft,
      checkins,
      scenarios: goalScenarios,
      onCreate: (input: NewGoalScenario) => void create(input),
    }),
    [draft, checkins, goalScenarios, create],
  )
}
