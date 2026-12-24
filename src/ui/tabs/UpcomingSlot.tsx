import type { ExpenseActions, TransactionSeed } from '../actions'
import { useReviewCore } from '../capture/reviewContext'
import type { ExpenseModel } from '../expenseModel'
import { UpcomingCard } from './UpcomingCard'
import { UpcomingGroup, type UpcomingNarrowing } from './UpcomingGroup'
import { useRecurringMarks } from './useRecurringMarks'
import { useUpcoming } from './useUpcoming'

/**
 * The charges due now on the Transactions tab, once they and what the bank pushes say about them are known: as the
 * first group of the list, or as a card of their own above it. A charge a waiting push stands for opens that push in
 * the add form, through the To review list.
 */
export function UpcomingSlot({
  model,
  month,
  onAdd,
  group,
}: {
  model: ExpenseModel
  month: string
  onAdd: ExpenseActions['onAdd']
  /** Drawn as the list's first group, whose rows a swipe opens when `swipe` is set; a card when left out. */
  group?: { swipe: boolean; narrowing: UpcomingNarrowing } | undefined
}) {
  const upcoming = useUpcoming(model, month)
  const recurring = useRecurringMarks(model, upcoming.suggestions)
  const core = useReviewCore()
  if (upcoming.suggestions.length === 0 || !recurring.ready) return null
  const shared = {
    suggestions: recurring.suggestions,
    month,
    today: upcoming.today,
    lookup: model.lookup,
    // A push's form goes through the To review list, which sends any decision still waiting out its undo first.
    onAdd: (seed: TransactionSeed) => (seed.recommendationId && core ? core.openForm(seed) : onAdd(seed)),
  }
  return group ? (
    <UpcomingGroup {...shared} swipe={group.swipe} narrowing={group.narrowing} />
  ) : (
    <UpcomingCard {...shared} />
  )
}
