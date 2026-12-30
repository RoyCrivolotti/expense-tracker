import { useState } from 'react'
import type { ReimbursementDraft } from '#src/domain/engine/reimbursementDraft.ts'
import { formatMoneyInput, type MoneyFormat } from '#src/engine/money.ts'
import type { SentReimbursement } from './useReimbursement'
import { todayIso } from '../components/transactionFormState'
import { usePopoverTrapPause } from '../hooks/usePopoverTrapPause'

const NOTHING = { amountCents: 0, description: '', accountId: 0, categoryId: 0, selectedIds: [] }

/** What the sheet opens on: what was sent before and got no answer, else the draft. Empty only while there is neither. */
function openingOf(
  draft: ReimbursementDraft | null,
  sent: SentReimbursement | null,
) {
  if (sent) return { ...sent.input, selectedIds: sent.transactionIds }
  return { ...(draft ?? NOTHING), date: todayIso() }
}

/** What the sheet holds while it is open: the ticks, the figure typed, the name, the date and where it goes. */
export function useReimbursementState(
  draft: ReimbursementDraft | null,
  format: MoneyFormat,
  /** What was sent before and got no answer: the sheet opens on that. */
  sent: SentReimbursement | null = null,
) {
  const [opening] = useState(() => openingOf(draft, sent))
  // Whether the way out of a payment that got no answer is being asked about.
  const [leaving, setLeaving] = useState(false)
  const [selected, setSelected] = useState<Set<number>>(() => new Set(opening.selectedIds))
  const [amount, setAmount] = useState(() => formatMoneyInput(opening.amountCents, format))
  // Whether the figure still tracks the ticks. Once it has been typed over it
  // stops moving on its own — an employer's payment is often not the claim total,
  // and silently rewriting what was typed would be worse than a stale default.
  const [amountEdited, setAmountEdited] = useState(false)
  // The payment's description *is* the report's name — PastReport reads it back
  // off the transaction, so there is nothing extra to store. Seeded from the
  // draft and editable, because "Reimbursement — Work travel" tells you nothing
  // once there are four of them.
  const [name, setName] = useState(() => opening.description)
  const [date, setDate] = useState(opening.date)
  const [accountId, setAccountId] = useState(opening.accountId)
  const [categoryId, setCategoryId] = useState(opening.categoryId)
  // Pauses this Modal's own trap while the date popover is open, the same way
  // TransactionModal does for its fields — otherwise Escape closes both at once.
  const [datePopoverOpen, setDatePopoverOpen] = usePopoverTrapPause()
  return {
    leaving,
    setLeaving,
    selected,
    setSelected,
    amount,
    setAmount,
    amountEdited,
    setAmountEdited,
    name,
    setName,
    date,
    setDate,
    accountId,
    setAccountId,
    categoryId,
    setCategoryId,
    datePopoverOpen,
    setDatePopoverOpen,
  }
}

export type ReimbursementState = ReturnType<typeof useReimbursementState>
