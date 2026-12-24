import { useEffect, useId, useState } from 'react'
import type { Transaction } from '#src/types.ts'
import { groupTransactionsByFlag, summarizeFlagGroups } from '#src/domain/engine/flagGroups.ts'
import type { ExpenseActions } from '../actions'
import { useReviewCore } from '../capture/reviewContext'
import { Modal } from '../components/Modal'
import { Presence } from '../components/Presence'
import { InstallmentPlansModal } from '../definitions/InstallmentPlansModal'
import type { ExpenseModel } from '../expenseModel'
import { EXIT_MS } from '../hooks/motion'
import { useToast } from '../hooks/useToast'
import { CardPaymentIcon, FlagIcon } from '../icons'
import { FlaggedCard } from './FlaggedCard'
import { InstallmentsCard } from './InstallmentsCard'
import { scrollToResults } from './scrollToResults'
import type { TabState } from './TransactionsTabParts'
import type { TabOverlays } from './useTabOverlays'
import styles from './tabs.module.css'

type Open = 'flagged' | 'plans' | null

/** The two buttons' ids, so focus can be handed back to the one that opened a sheet. */
type Openers = Record<'flagged' | 'plans', string>

type CloseThen = <A extends unknown[]>(fn: (...args: A) => void) => (...args: A) => void

interface Props {
  model: ExpenseModel
  month: string
  actions: ExpenseActions
  state: TabState
  overlays: TabOverlays
  onLockedFilterPress: () => void
}

/**
 * Flagged and Plans as two buttons above the list rather than two cards over it. Each opens a sheet holding what the
 * card held, unchanged. An action there that opens a sheet of its own (a report, a reimbursement, managing flags or
 * plans) closes this one first, since two sheets would fight over the keyboard; editing or adding a payment opens the
 * form over it, and the sheet stands down while the form is up.
 */
export function ListShortcuts({ model, month, actions, state, overlays, onLockedFilterPress }: Props) {
  const [open, setOpen] = useState<Open>(null)
  const [managingPlans, setManagingPlans] = useState(false)
  const formOpen = useReviewCore()?.formOpen ?? false
  const groups = groupTransactionsByFlag(model.dataset.transactions, model.dataset.flags)
  const hasPlans = model.dataset.installmentPlans.length > 0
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

  const reportOpened = useKeyboardBackAfterReport(overlays.reportFlagId, openers.flagged)

  // The last flag cleared, or the last plan deleted, leaves nothing for its sheet to hold. Closed as it renders (React's
  // way to adjust state to new props), so the sheet does not open again by itself when a flag is next used.
  if ((open === 'flagged' && groups.length === 0) || (open === 'plans' && !hasPlans)) setOpen(null)

  return (
    <>
      <ShortcutButtons
        flaggedCount={groups.length > 0 ? summarizeFlagGroups(groups).count : null}
        hasPlans={hasPlans}
        openers={openers}
        onOpen={setOpen}
      />
      <Presence show={open === 'flagged'} exitMs={EXIT_MS.sheet}>
        <Modal title="Flagged" onClose={close} trapPaused={formOpen}>
          <FlaggedSheetBody
            {...{ model, month, actions, state, overlays, onLockedFilterPress, closeThen }}
            onReport={(flagId) => {
              reportOpened()
              overlays.setReportFlagId(flagId)
            }}
          />
        </Modal>
      </Presence>
      <Presence show={open === 'plans'} exitMs={EXIT_MS.sheet}>
        <Modal title="Plans" onClose={close} trapPaused={formOpen}>
          <InstallmentsCard
            model={model}
            actions={actions}
            month={month}
            bare={{ onManage: closeThen(() => setManagingPlans(true)) }}
          />
        </Modal>
      </Presence>
      <Presence show={managingPlans} exitMs={EXIT_MS.sheet}>
        <InstallmentPlansModal model={model} actions={actions} onClose={() => setManagingPlans(false)} />
      </Presence>
    </>
  )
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

/** The two buttons; each is there only when its sheet would hold something, as the cards were. */
function ShortcutButtons({
  flaggedCount,
  hasPlans,
  openers,
  onOpen,
}: {
  /** What the Flagged card's line counted, or null when nothing is flagged. */
  flaggedCount: number | null
  hasPlans: boolean
  openers: Openers
  onOpen: (open: Open) => void
}) {
  if (flaggedCount === null && !hasPlans) return null
  return (
    <div className={styles.listShortcuts}>
      {flaggedCount !== null ? (
        <button
          type="button"
          className={styles.filterToggle}
          aria-haspopup="dialog"
          aria-label={`Flagged, ${flaggedCount} item${flaggedCount === 1 ? '' : 's'}`}
          id={openers.flagged}
          onClick={() => onOpen('flagged')}
        >
          <FlagIcon className={styles.filterToggleIcon} aria-hidden="true" />
          <span>Flagged · {flaggedCount}</span>
        </button>
      ) : null}
      {hasPlans ? (
        <button
          type="button"
          className={styles.filterToggle}
          aria-haspopup="dialog"
          id={openers.plans}
          onClick={() => onOpen('plans')}
        >
          <CardPaymentIcon className={styles.filterToggleIcon} aria-hidden="true" />
          <span>Plans</span>
        </button>
      ) : null}
    </div>
  )
}

/** The Flagged card's own handlers, as the card had them on the page, with the sheet closed before any that leaves it. */
function FlaggedSheetBody({
  model,
  month,
  actions,
  state,
  overlays,
  onLockedFilterPress,
  closeThen,
  onReport,
}: Props & { closeThen: CloseThen; onReport: (flagId: number) => void }) {
  const { showToast } = useToast()
  return (
    <FlaggedCard
      bare
      model={model}
      month={month}
      onFilterByFlag={closeThen((flagId: number) => {
        // Jumping from the (all-time) flags into the (month-scoped) list has to widen the date scope too, or the rows
        // just clicked through mostly vanish.
        state.setFlagId(flagId)
        state.setDateScope('allDates')
        scrollToResults()
      })}
      filterLocked={state.selectMode}
      onLockedFilterPress={onLockedFilterPress}
      onOpenReport={closeThen(onReport)}
      onSettle={closeThen(overlays.reimbursement.open)}
      onManage={closeThen(() => overlays.setManagingFlags(true))}
      onViewPast={overlays.past.entry ? closeThen(overlays.past.entry) : undefined}
      onSelect={actions.onEdit}
      onClearFlag={(txn: Transaction) => {
        void actions.updateTransaction(txn.id, { flagId: null }).catch((error: unknown) => {
          showToast(error instanceof Error ? error.message : 'Could not clear the flag', 'error')
        })
      }}
      onClearGroup={closeThen(overlays.setClearingGroup)}
    />
  )
}
