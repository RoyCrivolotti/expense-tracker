import { useEffect, useId, useState, type ReactNode } from 'react'
import { groupTransactionsByFlag, summarizeFlagGroups } from '#src/domain/engine/flagGroups.ts'
import type { ExpenseActions } from '../actions'
import { useReviewCore } from '../capture/reviewContext'
import {
  ShortcutButtons,
  ShortcutSheets,
  type CloseThen,
  type Openers,
  type OpenShortcut,
  type ShortcutProps,
} from './ListShortcuts'

/**
 * Flagged and Plans as two buttons above the list rather than two cards over it. Each opens a sheet holding what the
 * card held, unchanged. An action there that opens a sheet of its own (a report, a reimbursement, managing flags or
 * plans) closes this one first, since two sheets would fight over the keyboard; editing or adding a payment opens the
 * form over it, and the sheet stands down while the form is up.
 *
 * The buttons and the sheets come apart because the buttons sit in the bar pinned over the list, and a sheet drawn
 * inside that bar would be held to its box and stay under the app header.
 */
export function useListShortcuts({
  actions,
  ...shared
}: Omit<ShortcutProps, 'actions'> & {
  /** Undefined while the app is read-only: there are no buttons then, and no sheet. */
  actions: ExpenseActions | undefined
}): { buttons: ReactNode; sheets: ReactNode } {
  const { dataset } = shared.model
  const [open, setOpen] = useState<OpenShortcut>(null)
  const [managingPlans, setManagingPlans] = useState(false)
  const formOpen = useReviewCore()?.formOpen ?? false
  const groups = groupTransactionsByFlag(dataset.transactions, dataset.flags)
  const hasPlans = dataset.installmentPlans.length > 0
  const idBase = useId()
  const openers: Openers = { flagged: `${idBase}-flagged`, plans: `${idBase}-plans` }
  const close = () => setOpen(null)
  const closeThen: CloseThen =
    (fn) =>
    (...args) => {
      const opener = open ? document.getElementById(openers[open]) : null
      close()
      // The sheet opened next gives the keyboard back, once it closes, to whatever held it when it opened. Handed to
      // the button now, that is the button, not a control of this sheet, which will be gone by then.
      opener?.focus({ preventScroll: true })
      fn(...args)
    }
  const { reportFlagId, setReportFlagId } = shared.overlays
  const reportOpened = useKeyboardBackAfterReport(reportFlagId, openers.flagged)

  // The last flag cleared, or the last plan deleted, leaves nothing for its sheet to hold, and a read-only app has
  // neither sheet. Closed as it renders (React's way to adjust state to new props), so the sheet does not open again by
  // itself when a flag is next used or the app can write again.
  const holds = open === 'flagged' ? groups.length > 0 : hasPlans
  if (open && !(actions && holds)) setOpen(null)
  if (managingPlans && !actions) setManagingPlans(false)

  if (!actions) return { buttons: null, sheets: null }
  const flaggedCount = groups.length > 0 ? summarizeFlagGroups(groups).count : null
  return {
    buttons: <ShortcutButtons {...{ flaggedCount, hasPlans, openers }} onOpen={setOpen} />,
    sheets: (
      <ShortcutSheets
        {...shared}
        {...{ actions, open, managingPlans, formOpen, closeThen }}
        onManagePlans={setManagingPlans}
        onClose={close}
        onReport={(flagId) => {
          reportOpened()
          setReportFlagId(flagId)
        }}
      />
    ),
  }
}

/**
 * The expense report is a page of its own, not a sheet, and keeps no note of what opened it. Once a report opened from
 * the Flagged sheet closes, the Flagged button takes the keyboard back, as it does from every sheet opened from there.
 * Returns what to call as such a report opens.
 */
function useKeyboardBackAfterReport(
  reportFlagId: number | null,
  openerId: string,
): () => void {
  const [opened, setOpened] = useState(false)
  const [refocus, setRefocus] = useState(0)
  if (opened && reportFlagId === null) {
    setOpened(false)
    setRefocus((n) => n + 1)
  }
  useEffect(() => {
    if (refocus > 0) document.getElementById(openerId)?.focus({ preventScroll: true })
  }, [refocus, openerId])
  return () => setOpened(true)
}
