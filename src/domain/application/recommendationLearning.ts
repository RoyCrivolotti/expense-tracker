/** What a recommendation's decision teaches: the push's template and the merchant's name, from the row the person saved. */
import { learnFromAccept, learnFromDismiss, outcomeOf, pushHadDigits, storedSlots } from '../capture/learn'
import type { SavedRow, ShownRecommendation, TemplateFacts } from '../capture/learn'
import { merchantKeyOf, merchantVotes, type SavedForMerchant } from '../capture/merchants'
import { bankMerchantName } from '../capture/review'
import type { Slot } from '../capture/slots'
import { suggestFor, type MerchantRow, type Suggestion } from '../capture/suggestion'
import { cleanText } from '../capture/text'
import type { CaptureRepository } from '../ports/captureRepository'
import type { Recommendation } from '../ports/captureRecommendations'
import type { RecommendationEvent } from '../ports/captureLearning'
import type { Transaction } from '../types'

/** What a decision learns from the row the person saved or linked. */
export type Saved = SavedRow & SavedForMerchant

export function savedRow(
  t: Pick<Transaction, 'amountCents' | 'type' | 'accountId' | 'description' | 'categoryId'>,
): Saved {
  return {
    amountCents: t.amountCents,
    type: t.type,
    accountId: t.accountId,
    description: t.description,
    categoryId: t.categoryId,
  }
}

/**
 * The list's suggestion for a recommendation, worked out again from the push that made it and the pushes joined to it,
 * as `withSuggestions` works it out on a read.
 */
export function suggestionAgain(
  rec: Recommendation,
  event: RecommendationEvent,
  slots: readonly Slot[],
  merchants: readonly MerchantRow[],
): Suggestion {
  const input = { amountCents: rec.amountCents, accountId: rec.accountId, suggestedType: rec.suggestedType }
  return suggestFor({ ...input, slots, joined: event.joined }, event.facts, merchants)
}

/**
 * The payment as the card showed it: the list's suggestion, worked out again from what was known before this decision,
 * so nothing has to be stored on a read. When the suggestion names no description the card fell back to the phone's
 * own history, which the server cannot see, and then to the bank's text; the bank's text is what is compared, since the
 * phone's history rarely names a merchant.
 */
function shownOf(
  rec: Recommendation,
  event: RecommendationEvent,
  slots: Slot[],
  merchants: MerchantRow[],
): ShownRecommendation {
  const s = suggestionAgain(rec, event, slots, merchants)
  const bankText = rec.merchantRaw === null ? '' : bankMerchantName(cleanText(rec.merchantRaw))
  return {
    amountCents: s.amountCents,
    suggestedType: s.type,
    accountId: s.accountId,
    description: s.description ?? bankText,
    categoryId: s.categoryId,
  }
}

/** What a person decided about a recommendation, as far as learning goes. */
export type LearnedDecision = { kind: 'submitted' | 'linked'; saved: Saved } | { kind: 'dismissed' | 'duplicate' }

/** The template's facts after the decision, or null when it teaches the template nothing. */
function taughtFacts(
  facts: TemplateFacts,
  decision: LearnedDecision,
  slots: Slot[],
  last4: string | null,
  at: string,
): TemplateFacts | null {
  if ('saved' in decision) return learnFromAccept(facts, slots, decision.saved, pushHadDigits(last4, slots))
  return decision.kind === 'dismissed' ? learnFromDismiss(facts, at) : null
}

/** What `capture_events.outcome` keeps of the decision. A duplicate is a dismissal there, as the diagnostics count it. */
function outcomeFor(
  decision: LearnedDecision,
  shown: () => ShownRecommendation,
): string {
  if (!('saved' in decision)) return 'dismissed'
  return decision.kind === 'submitted' ? outcomeOf(shown(), decision.saved) : 'linked'
}

/**
 * Teaches the template of the push behind a recommendation what the person just decided, and records the outcome on
 * the push. An accept also votes for what the person called the merchant (`merchantVotes`); a dismissal teaches the
 * merchant nothing, since dismissing says the push was not a payment, not what the merchant is called. A `duplicate`
 * is recorded as dismissed and teaches nothing at all: the announcement was right about the bill, so counting it
 * against its wording would mute every bill the bank announces after three of them. Called only
 * after this request's decide changed the row, so a retry that lost the race teaches nothing. `rec` is the
 * recommendation as it was before the decision. Best effort: the decision has been made whatever happens here, so a
 * failure is logged by its class alone (a message could quote the push) and the request still succeeds.
 */
export async function learnAfterDecision(
  captures: CaptureRepository,
  owner: string,
  rec: Recommendation,
  decision: LearnedDecision,
  now: Date,
): Promise<void> {
  try {
    // An add is compared with the suggestion the card showed, which needs the merchant's rows as they were.
    const key = decision.kind === 'submitted' ? merchantKeyOf(rec.merchantRaw) : null
    const [event, merchants] = await Promise.all([
      captures.eventOfRecommendation(owner, rec.id),
      key === null ? Promise.resolve([]) : captures.merchantRows(owner, key),
    ])
    if (!event) return
    const { facts, templateId } = event
    const slots = storedSlots(event.slots)
    const outcome = outcomeFor(decision, () => shownOf(rec, event, slots, merchants))
    const votes = 'saved' in decision ? merchantVotes(rec.merchantRaw, decision.saved) : []
    const at = now.toISOString()
    const taught = facts === null ? null : taughtFacts(facts, decision, slots, event.last4, at)
    const learned = taught === null || templateId === null ? null : { templateId, facts: taught }
    await captures.applyDecisionLearning(owner, rec.id, { template: learned, merchants: votes, outcome, at })
  } catch (error) {
    console.error('capture: learning failed', error instanceof Error ? error.name : 'unknown')
  }
}
