import { useRef, useState } from 'react'
import type { ExpenseActions } from '../actions'
import type { FlagGroup } from '#src/domain/engine/flagGroups.ts'
import { MaybeSavedError } from '#src/data/addOnce.ts'
import type { NewTransaction } from '#src/data/dataSource.ts'
import { holdUpdateReload } from '../hooks/updateReloadHold'
import { recordReimbursement, reimbursementFailureCopy } from './recordReimbursement'

/** A payment that was sent for a claim, and the rows it covers. */
export interface SentReimbursement {
  group: FlagGroup
  input: NewTransaction
  transactionIds: number[]
}

export interface Reimbursement {
  /** The claim being settled, or null when the sheet is closed. */
  group: FlagGroup | null
  busy: boolean
  /** Set when the last attempt failed; the payment was rolled back. */
  error: string | null
  /**
   * What was sent for this claim and got no answer, so it may be saved: the sheet shows that and can only send it again
   * or be left. Null otherwise.
   */
  unanswered: SentReimbursement | null
  open: (group: FlagGroup) => void
  cancel: () => void
  /** Closes the sheet and lets go of what was sent, once the person was told that it may be saved. */
  leave: () => void
  record: (
    input: Omit<NewTransaction, 'type' | 'cancelled'>,
    transactionIds: number[],
  ) => void
}

/**
 * What was sent for each claim, by its flag, from the press until it is known how it ended or the person leaves it. Not
 * the sheet's, nor the tab's: a payment that may be saved is still that when either has been closed and opened again.
 */
const sentFor = new Map<number, SentReimbursement & { letGo: () => void }>()

function letGo(flagId: number): void {
  sentFor.get(flagId)?.letGo()
  sentFor.delete(flagId)
}

/**
 * The settle-a-claim sheet's state, out of the Transactions tab.
 *
 * Extracted so the failure path is testable: the tab is a heavy component and
 * this was eighteen lines of orchestration inside its JSX, where the only way
 * to exercise the rollback message was to mount the whole screen.
 */
export function useReimbursement(actions: ExpenseActions | undefined): Reimbursement {
  const [group, setGroup] = useState<FlagGroup | null>(null)
  const [unanswered, setUnanswered] = useState<SentReimbursement | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The claim on screen when an answer comes, which may be another one by then.
  const onScreen = useRef<number | null>(null)

  const show = (next: FlagGroup | null) => {
    const sent = (next && sentFor.get(next.flag.id)) ?? null
    onScreen.current = next && next.flag.id
    setGroup(sent?.group ?? next)
    setError(null)
    // A sheet on its way out keeps what it shows.
    if (next) setUnanswered(sent)
  }

  const record: Reimbursement['record'] = (
    input,
    transactionIds,
  ) => {
    if (!actions || !group) return
    const flagId = group.flag.id
    let sent = sentFor.get(flagId)
    if (!sent) {
      // A reload for a new version would forget it.
      sent = { group, input: { ...input, type: 'refund', cancelled: false }, transactionIds, letGo: holdUpdateReload() }
      sentFor.set(flagId, sent)
    }
    const here = (then: () => void) => onScreen.current === flagId && then()
    setBusy(true)
    setError(null)
    void recordReimbursement(actions, sent.input, sent.transactionIds)
      .then(() => {
        letGo(flagId)
        here(() => show(null))
      })
      .catch((e: unknown) => {
        if (e instanceof MaybeSavedError) {
          here(() => setUnanswered(sent))
          return
        }
        letGo(flagId)
        here(() => {
          setUnanswered(null)
          setError(reimbursementFailureCopy(e))
        })
      })
      .finally(() => setBusy(false))
  }

  return {
    group,
    busy,
    error,
    unanswered,
    open: show,
    cancel: () => show(null),
    leave: () => {
      if (group) letGo(group.flag.id)
      show(null)
    },
    record,
  }
}
