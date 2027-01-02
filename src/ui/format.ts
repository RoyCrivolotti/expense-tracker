import type {
  Account,
  Category,
  ExpenseDataset,
  Flag,
  InstallmentPlan,
  Label,
  Transaction,
  TransactionAttachment,
  TxnStatus,
  TxnType,
} from '../types'
import type { AttachmentCounts } from '../domain/data/ledgerParts'
import { plansEmptiedBy } from '../domain/engine/paymentsOffPlans'
import { buildReimbursementLinks } from '../domain/engine/reimbursementLinks'

export interface Lookup {
  category: (id: number) => Category | undefined
  account: (id: number) => Account | undefined
  flag: (id: number) => Flag | undefined
  label: (id: number) => Label | undefined
  attachments: (transactionId: number) => TransactionAttachment[]
  /** How many receipts a transaction has, which a model that has not read the list can still say. */
  attachmentCount: (transactionId: number) => number
  categoryName: (id: number) => string
  accountName: (id: number) => string
  installmentPlan: (id: number) => InstallmentPlan | undefined
  /** How many plans go when these payments are deleted or taken off them (`withPaymentsOff`). */
  plansEmptiedBy: (ids: Iterable<number>) => number
  /** The reimbursement that settled this transaction, if one has. */
  settlementFor: (transactionId: number) => Transaction | undefined
  /** The transactions this reimbursement settled, oldest first. */
  settledBy: (reimbursementId: number) => Transaction[]
}

export function buildLookup(
  dataset: ExpenseDataset,
  counts: AttachmentCounts = {},
): Lookup {
  const cats = new Map(dataset.categories.map((c) => [c.id, c]))
  const accs = new Map(dataset.accounts.map((a) => [a.id, a]))
  const plans = new Map(dataset.installmentPlans.map((p) => [p.id, p]))
  const flags = new Map(dataset.flags.map((f) => [f.id, f]))
  const labels = new Map(dataset.labels.map((l) => [l.id, l]))
  // Grouped once per dataset rather than filtered per row: the transactions
  // list re-renders often and this would otherwise be quadratic.
  const attachmentsByTxn = new Map<number, TransactionAttachment[]>()
  for (const attachment of dataset.attachments) {
    const bucket = attachmentsByTxn.get(attachment.transactionId)
    if (bucket) bucket.push(attachment)
    else attachmentsByTxn.set(attachment.transactionId, [attachment])
  }
  const links = buildReimbursementLinks(dataset.transactions)

  return {
    category: (id) => cats.get(id),
    account: (id) => accs.get(id),
    flag: (id) => flags.get(id),
    label: (id) => labels.get(id),
    attachments: (transactionId) => attachmentsByTxn.get(transactionId) ?? [],
    attachmentCount: (transactionId) => attachmentsByTxn.get(transactionId)?.length ?? counts[transactionId] ?? 0,
    categoryName: (id) => cats.get(id)?.name ?? 'Uncategorised',
    accountName: (id) => accs.get(id)?.name ?? 'Unknown',
    installmentPlan: (id) => plans.get(id),
    plansEmptiedBy: (ids) => plansEmptiedBy(dataset, ids),
    settlementFor: links.settlementFor,
    settledBy: links.settledBy,
  }
}

const DAY_FMT = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
})

const SHORT_DAY_FMT = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
})

export function formatDayLabel(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  if (!y || !m || !d) return iso
  return DAY_FMT.format(new Date(Date.UTC(y, m - 1, d)))
}

/** Compact date for dense rows (e.g. "22 Jun"). */
export function shortDayLabel(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  if (!y || !m || !d) return iso
  return SHORT_DAY_FMT.format(new Date(Date.UTC(y, m - 1, d)))
}

/** A posted row says nothing about its status; the others say what they are under the amount. */
export function showsStatusWord(status: TxnStatus): boolean {
  return status !== 'posted'
}

export const STATUS_LABEL: Record<TxnStatus, string> = {
  posted: 'Posted',
  forecast: 'Forecast',
  cancelled: 'Cancelled',
}

/** The kind of an amount that is neither money in nor spent. Its figure is in the text colour, like spending, so
    wherever such an amount is shown this word goes with it. */
export function typeWord(
  type: TxnType,
  amountCents: number,
): string | null {
  if (type === 'refund') return 'Refund'
  if (type !== 'investment') return null
  return amountCents < 0 ? 'Withdrawn' : 'Invested'
}
