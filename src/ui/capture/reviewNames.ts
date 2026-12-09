import type { SavedName } from '#src/domain/capture/savedNames.ts'
import type { SeriesHint } from '#src/domain/capture/seriesMatch.ts'
import type { Suggestion } from '#src/domain/capture/suggestion.ts'
import { foldTitle } from '#src/domain/capture/text.ts'
import type { SeedNameOption, SeedNames } from '../actions'
import type { ExpenseModel } from '../useExpenseData'
import { dueOn } from './reviewFormat'

/** How many names the form offers as buttons. The rest are counted, not listed. */
export const NAMES_SHOWN = 4

/** The one series a hint names, as a name to pick: it leads, and says it is the monthly charge and when it is due. */
function seriesOption(hint: SeriesHint | null): SeedNameOption[] {
  if (!hint || hint.kind === 'none' || hint.kind === 'choose') return []
  const { description, categoryId, usualDate } = hint.series
  return [{ description, categoryId, detail: `Monthly, ${dueOn(usualDate)}` }]
}

/**
 * The names a payment could go under, for the add form to offer as buttons: the monthly charge it fits first, then
 * the names its shop was saved under before, as the list orders them (the one saved for this exact bank text ahead of
 * those saved for another spelling, each most recent first). A name shows the category last saved with it, while that
 * category is still in use; one that is not fills the name alone.
 *
 * Null with fewer than two to choose between, and for a payment two series fit, which has a question of its own. It
 * only offers: nothing here fills a field or changes whether one tap may add the payment.
 */
export function namesToOffer(
  suggestion: Suggestion | null | undefined,
  hint: SeriesHint | null,
  model: ExpenseModel,
): SeedNames | null {
  if (hint?.kind === 'choose') return null
  const monthly = seriesOption(hint)
  const taken = new Set(monthly.map((o) => foldTitle(o.description)))
  const names = suggestion?.names ?? { shown: [], total: 0 }
  const saved = names.shown.filter((n) => !taken.has(foldTitle(n.description)))
  const total = monthly.length + names.total - (names.shown.length - saved.length)
  if (total < 2) return null
  const options = [...monthly, ...saved.map((n) => savedOption(n, model))].slice(0, NAMES_SHOWN)
  return { options, more: total - options.length }
}

/** A saved name with the category last saved with it, while that category is still in use. */
function savedOption(
  name: SavedName,
  model: ExpenseModel,
): SeedNameOption {
  const category = name.categoryId === null ? undefined : model.lookup.category(name.categoryId)
  return category?.active
    ? { description: name.description, categoryId: category.id, detail: category.name }
    : { description: name.description, categoryId: null, detail: '' }
}

/** "2 names used before", for a row whose shop was saved under more than one name. Null with fewer. */
export function namesUsedNote(suggestion: Suggestion | null | undefined): string | null {
  const total = suggestion?.names?.total ?? 0
  return total >= 2 ? `${total} names used before` : null
}
