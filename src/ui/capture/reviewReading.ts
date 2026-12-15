import type { RecommendationInfo } from '#src/data/recommendationsApi.ts'
import { merchantHistory, type MerchantHistory, type MerchantIndex } from '#src/domain/capture/review.ts'
import { savedOnce, savedUnderMany } from '#src/domain/capture/suggestion.ts'
import { foldTitle } from '#src/domain/capture/text.ts'
import type { ExpenseModel } from '../useExpenseData'

/** The category and account the person's own history and settings give a payment, each null unless still in use. */
export function knownReferences(
  categoryIdFromHistory: number | null,
  accountId: number | null,
  model: ExpenseModel,
) {
  const category = categoryIdFromHistory === null ? undefined : model.lookup.category(categoryIdFromHistory)
  const account = accountId === null ? undefined : model.lookup.account(accountId)
  return {
    categoryId: category?.active ? category.id : null,
    categoryName: category?.active ? category.name : null,
    accountId: account?.active ? account.id : null,
    accountName: account?.active ? account.name : null,
  }
}

/**
 * What the person's history says about the merchant. The server's suggestion when it names a description saved for
 * this bank text, since it remembers what the person added this merchant with whatever they typed; else the rows the
 * app holds, which match only when a typed description equals the bank's text; else what the server remembers under
 * another spelling of the shop, the weakest of the three, which fills the form and never earns one tap.
 */
export function historyOf(
  rec: RecommendationInfo,
  merchants: MerchantIndex,
  bankText: string | null,
): MerchantHistory {
  const s = rec.suggestion
  const remembered: MerchantHistory | null =
    s?.description != null
      ? { sightings: s.sightings, label: s.description, categoryId: s.categoryId, settled: s.settled }
      : null
  const typed = merchantHistory(merchants, bankText)
  // "Saved once" says the one save is all there is and that one more brings one tap, and one tap counts the server's
  // saves. So the ledger must not hold a second row for this merchant (one typed by hand before the save), and rows
  // typed by hand alone never say it: saving one of those makes the server's first save, not its second. A single row
  // under another name than the save's is such a second row too, not the save's own.
  if (remembered && s?.otherSpelling !== true) {
    const typedOtherwise = typed.label !== null && foldTitle(typed.label) !== foldTitle(s!.description!)
    return {
      ...remembered,
      savedOnce: savedOnce(s!) && typed.sightings <= 1 && !typedOtherwise,
      manyNames: savedUnderMany(s!) || typedOtherwise,
    }
  }
  if (typed.label !== null || remembered === null) return typed
  return { ...remembered, otherSpelling: true }
}

/** The amount, type and account the push's wording taught, and its flags; without a suggestion, the push's first reading. */
export function taught(rec: RecommendationInfo) {
  const s = rec.suggestion
  if (!s)
    return {
      amountCents: rec.amountCents,
      type: rec.suggestedType,
      accountId: rec.accountId,
      newShape: false,
      amountRelearned: false,
    }
  return {
    amountCents: s.amountCents,
    type: s.type,
    accountId: s.accountId,
    newShape: s.reasons.includes('new-shape'),
    amountRelearned: s.reasons.includes('amount-relearned'),
  }
}
