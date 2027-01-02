import { ConfirmSheet } from '../components/ConfirmSheet'
import { batchDeleteMessage } from './selectionCopy'

interface BatchDeleteConfirmProps {
  count: number
  /** Chosen rows that are not on screen, which the delete leaves alone. */
  hiddenCount?: number
  /** Plans that go with the last of their payments. */
  planCount?: number
  onConfirm: () => void
  onCancel: () => void
}

export function BatchDeleteConfirm({
  count,
  hiddenCount = 0,
  planCount = 0,
  onConfirm,
  onCancel,
}: BatchDeleteConfirmProps) {
  return (
    <ConfirmSheet
      title="Delete transactions?"
      message={batchDeleteMessage(count, hiddenCount, planCount)}
      confirmLabel="Delete"
      destructive
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  )
}
