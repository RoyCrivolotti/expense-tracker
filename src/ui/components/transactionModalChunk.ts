import { chunked } from './chunked'

// The add and edit form opens only on a press, so it stays out of the start-up bundle. `prefetchTransactionModal` asks
// for it once the first screen is up, and the service worker precaches it for an offline start.
const transactionModal = chunked(
  () => import('./TransactionModalReady'),
  (m) => m.TransactionModalReady,
)

export const ChunkedTransactionModal = transactionModal.Component
export const prefetchTransactionModal = transactionModal.prefetch
