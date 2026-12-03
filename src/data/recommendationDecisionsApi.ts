import type { SavedRow } from '../domain/ports/captureSame'
import { reqKept } from './apiClient'
import { path } from './recommendationsApi'

// Kept apart from `recommendationsApi`, which the app loads at once: only the review card makes these calls.

export async function dismissRecommendation(id: string): Promise<void> {
  await reqKept<{ ok: true }>(path(id, 'dismiss'), { method: 'POST' })
}

/**
 * Mutes the wording of a payment's notification and dismisses that payment, in one request. `confirmed` says the person
 * was told they have added payments of it; without that the server refuses to mute such a wording.
 */
export async function muteWording(
  templateId: string,
  recommendationId: string,
  confirmed: boolean,
): Promise<void> {
  await reqKept<{ ok: true }>(`/api/capture-templates/${encodeURIComponent(templateId)}/ignore`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ recommendationId, confirmed }),
  })
}

/** A question's other item, and both as the person saw them: the server takes no answer about anything else. */
export interface SameAbout {
  other: { payment: string } | { entry: number }
  seen: { amountCents: number | null; text: string | null; otherText: string | null }
  /** The row a refused save was to become, for an answer about that. */
  saved?: SavedRow
}

/** The answer to "Same payment?". On a yes the payment `id` is the one that goes. */
export async function answerSame(
  id: string,
  same: boolean,
  { other, seen, saved }: SameAbout,
): Promise<void> {
  await reqKept<{ ok: true }>(path(id, same ? 'same' : 'different'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...other, seen, saved }),
  })
}

/** What marking a payment as a card's bill sends: the statement to mark paid, if any, and the other payments with it. */
export interface CardBillMarking {
  accountId: number
  /** Null when the statement was marked paid already, or has nothing on it: the payments go, no statement is written. */
  statement: { yearMonth: string; paidOn: string } | null
  with: string[]
}

/** Marks the statement paid and takes the payment, and the others named, off the list. Creates no expense. */
export async function markCardBill(
  id: string,
  marking: CardBillMarking,
): Promise<void> {
  await reqKept<{ ok: true }>(path(id, 'card-bill'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ accountId: marking.accountId, ...(marking.statement ?? {}), with: marking.with }),
  })
}

/** The payment is not a card bill: it stays waiting, and the list stops asking about it and its merchant. */
export async function markNotCardBill(id: string): Promise<void> {
  await reqKept<{ ok: true }>(path(id, 'not-card-bill'), { method: 'POST' })
}
