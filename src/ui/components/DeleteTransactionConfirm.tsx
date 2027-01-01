import { useState } from 'react'
import type { Transaction } from '#src/types.ts'
import type { Lookup } from '../format'
import { EXIT_MS } from '../hooks/motion'
import { ConfirmSheet } from './ConfirmSheet'
import { PresenceValue } from './Presence'
import type { useConfirmedDelete } from './useConfirmedDelete'

function deleteConfirmMessage(
  txn: Transaction,
  lookup: Lookup,
): string {
  const label = txn.description || lookup.categoryName(txn.categoryId)
  const plan = lookup.plansEmptiedBy([txn.id]) > 0 ? ' and its plan' : ''
  return `"${label}"${plan} will be removed permanently.`
}

/** The question before one transaction is deleted, asked the same way from a swiped row and from the edit sheet. */
export function DeleteTransactionConfirm({
  txn,
  lookup,
  onConfirm,
  onCancel,
}: {
  txn: Transaction
  lookup: Lookup
  onConfirm: () => void
  onCancel: () => void
}) {
  // Said as it was asked: once the payment is deleted it has no plan to name, and the question is still leaving.
  const [message] = useState(() => deleteConfirmMessage(txn, lookup))
  return (
    <ConfirmSheet
      title="Delete transaction?"
      message={message}
      confirmLabel="Delete"
      destructive
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  )
}

/** The question for the row the edit sheet shows, while `del` is asking. */
export function DeleteQuestion({
  del,
  txn,
  lookup,
}: {
  del: ReturnType<typeof useConfirmedDelete>
  txn: Transaction | null
  lookup: Lookup
}) {
  return (
    <PresenceValue value={del.asking ? txn : null} exitMs={EXIT_MS.sheet}>
      {(held) => (
        <DeleteTransactionConfirm
          txn={held}
          lookup={lookup}
          onConfirm={() => void del.confirm()}
          onCancel={() => del.ask(false)}
        />
      )}
    </PresenceValue>
  )
}
