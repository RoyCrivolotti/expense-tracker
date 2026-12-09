import { Suspense } from 'react'
import type { ExpenseActions, ExpenseModalState } from './actions'
import { ChunkBoundary } from './components/ChunkBoundary'
import { ChunkLoading, FormUnavailable } from './components/ChunkFallbacks'
import { ChunkedTransactionModal as TransactionModal } from './components/transactionModalChunk'
import type { ExpenseModel } from './useExpenseData'

export function ActiveTransactionModal({
  modal,
  actions,
  model,
  onClose,
}: {
  modal: Exclude<ExpenseModalState, null>
  actions: ExpenseActions
  model: ExpenseModel
  onClose: () => void
}) {
  // The form is in its own chunk, which is here by the time anyone presses Add. Should it not be, a line says it is
  // loading, and a failure says so in a sheet that closes like the form and offers a reload.
  return (
    <ChunkBoundary fallback={<FormUnavailable onClose={onClose} />}>
      <Suspense fallback={<ChunkLoading label="Loading the form…" overlay />}>
        <TransactionModal
          model={model}
          actions={actions}
          editing={modal.mode === 'edit' ? modal.txn : null}
          seed={modal.mode === 'add' ? modal.seed : undefined}
          hint={modal.mode === 'add' ? modal.hint : undefined}
          onClose={onClose}
        />
      </Suspense>
    </ChunkBoundary>
  )
}
