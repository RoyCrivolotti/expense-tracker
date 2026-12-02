import { ApiError, req } from './apiClient'

/** A remembered answer to "is this a card bill?": a sender (its merchant key) and the card it pays, or a no. */
export interface RememberedCardBill {
  key: string
  answer: 'yes' | 'no'
  /** The card a yes names; null for a no and for a yes whose card was deleted since. */
  card: { id: number; name: string; active: boolean } | null
  updatedAt: string
}

/** A plain read each time Settings opens: the answers are in no cached copy of the ledger. */
export async function fetchCardBillAnswers(): Promise<RememberedCardBill[]> {
  return (await req<{ cardBills: RememberedCardBill[] }>('/api/capture-card-bills')).cardBills
}

/**
 * Forgets the answer for a sender, so its next payment is asked about again. The key goes in the body, not the
 * address. A 404 means there is no answer left to forget, which is what Forget is for, so it is not an error here: a
 * second tap, or a repeat after a lost answer, ends the same way as the first.
 */
export async function forgetCardBillAnswer(key: string): Promise<void> {
  try {
    await req<{ ok: true }>('/api/capture-card-bills', {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key }),
    })
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 404)) throw error
  }
}
