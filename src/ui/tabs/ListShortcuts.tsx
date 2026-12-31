import type { Transaction } from '#src/types.ts'
import type { ExpenseActions } from '../actions'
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

export type OpenShortcut = 'flagged' | 'plans' | null

/** The two buttons' ids, so focus can be handed back to the one that opened a sheet. */
export type Openers = Record<'flagged' | 'plans', string>

export type CloseThen = <A extends unknown[]>(fn: (...args: A) => void) => (...args: A) => void

export interface ShortcutProps {
  model: ExpenseModel
  month: string
  actions: ExpenseActions
  state: TabState
  overlays: TabOverlays
  onLockedFilterPress: () => void
}

/** The two buttons; each is there only when its sheet would hold something, as the cards were. */
export function ShortcutButtons({
  flaggedCount,
  hasPlans,
  openers,
  onOpen,
}: {
  /** What the Flagged card's line counted, or null when nothing is flagged. */
  flaggedCount: number | null
  hasPlans: boolean
  openers: Openers
  onOpen: (open: OpenShortcut) => void
}) {
  if (flaggedCount === null && !hasPlans) return null
  return (
    <div className={styles.listShortcuts} {...(flaggedCount !== null ? { 'data-flagged': '' } : {})}>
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
          <span className={styles.flaggedWord}>Flagged · </span>
          <span className={styles.flaggedCount}>{flaggedCount}</span>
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
          <span className={styles.plansWord}>Plans</span>
        </button>
      ) : null}
    </div>
  )
}

interface ShortcutSheetsProps extends ShortcutProps {
  open: OpenShortcut
  managingPlans: boolean
  onManagePlans: (managing: boolean) => void
  formOpen: boolean
  onClose: () => void
  closeThen: CloseThen
  onReport: (flagId: number) => void
}

/** What the two buttons open, each holding what its card held. */
export function ShortcutSheets({
  open,
  managingPlans,
  onManagePlans,
  formOpen,
  onClose,
  closeThen,
  onReport,
  ...shared
}: ShortcutSheetsProps) {
  const { model, month, actions } = shared
  return (
    <>
      <Presence show={open === 'flagged'} exitMs={EXIT_MS.sheet}>
        <Modal title="Flagged" onClose={onClose} trapPaused={formOpen}>
          <FlaggedSheetBody {...shared} closeThen={closeThen} onReport={onReport} />
        </Modal>
      </Presence>
      <Presence show={open === 'plans'} exitMs={EXIT_MS.sheet}>
        <Modal title="Plans" onClose={onClose} trapPaused={formOpen}>
          <InstallmentsCard
            model={model}
            actions={actions}
            month={month}
            bare={{ onManage: closeThen(() => onManagePlans(true)) }}
          />
        </Modal>
      </Presence>
      <Presence show={managingPlans} exitMs={EXIT_MS.sheet}>
        <InstallmentPlansModal model={model} actions={actions} onClose={() => onManagePlans(false)} />
      </Presence>
    </>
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
}: ShortcutProps & { closeThen: CloseThen; onReport: (flagId: number) => void }) {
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
