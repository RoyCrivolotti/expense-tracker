import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ExpenseDataSource } from '../data/dataSource'
import type { ExpenseData, ExpenseModel } from './expenseModel'
import { useExpenseActions } from './useExpenseActions'
import { gateWrites } from './gateWrites'
import type { ExpenseModalState } from './actions'
import { useExpenseTheme } from './hooks/useExpenseTheme'
import { needsOnboarding } from '../domain/onboarding/needsOnboarding'
import type { HubGrants } from '../hubNavItems'
import { useGuardLeave } from './nav/leaveGuardContext'
import { ExpensesOnboarding } from './components/ExpensesOnboarding'
import { KeepPlace } from './components/KeepPlace'
import { PresenceValue } from './components/Presence'
import { ActiveTransactionModal } from './ActiveTransactionModal'
import { prefetchTransactionModal } from './components/transactionModalChunk'
import { prefetchTabs } from './tabChunks'
import { ReviewProvider } from './capture/ReviewProvider'
import { EXIT_MS } from './hooks/motion'
import { useTabNavigation } from './useTabNavigation'
import { ExpensesShell } from './ExpensesShell'
import { ModelTips } from './tips/ModelTips'
import { clearOnboardingSkip, isOnboardingSkipped } from './onboarding/onboardingStorage'
import { useConnectivityState } from './hooks/useConnectivityState'
import { SessionContext } from './access/sessionContext'
import { signInAgainSheet } from './access/signInAgainChunk'
import { SignInEndedContext } from './access/signInEnded'
import { useConnectivity } from './hooks/useConnectivity'
import { usePullToRefresh } from './hooks/usePullToRefresh'
import { useRefreshAll } from './hooks/useRefreshAll'
import { useRefreshToast } from './hooks/useRefreshToast'
import { useToast } from './hooks/useToast'

/** The month the user picked, else the one a selection is holding, else the newest. */
function shownMonth(
  picked: string | null,
  held: string | null,
  months: string[],
): string {
  return picked ?? held ?? months[months.length - 1] ?? ''
}

/** A model that holds only the months looked at reads the rows of the month shown. */
function useViewMonth(
  viewMonth: ((month: string) => void) | undefined,
  month: string,
): void {
  useEffect(() => {
    viewMonth?.(month)
  }, [viewMonth, month])
}

export interface ReadyProps {
  source: ExpenseDataSource
  model: ExpenseModel
  applyPatch: ExpenseData['applyPatch']
  reload: () => void
  refreshing: boolean
  refreshOutcome: ExpenseData['refreshOutcome']
  viewMonth?: (month: string) => void
  hydrating: boolean
  ownerAccess?: { pendingCount: number }
  account?: string | undefined
  accountEmail?: string | null | undefined
  hubGrants: HubGrants
}

/** Whether the app is online or showing the saved copy, and the pull, button and toast that refresh it. */
function useShellRefresh({ reload, refreshing, refreshOutcome }: ReadyProps) {
  const online = useConnectivity()
  const { onCopy, readOnly, catchingUp = false, snapshotAt } = useConnectivityState()
  const signInEnded = useContext(SignInEndedContext)
  const contentRef = useRef<HTMLElement>(null)
  const refresh = useRefreshAll(reload)
  // The read behind a saved copy is a refresh already on its way, so a pull does not start another.
  const { pullPx, isPulling } = usePullToRefresh({
    onRefresh: refresh,
    enabled: online && !refreshing && !catchingUp,
    refreshing,
  })
  // A refresh that finds the sign-in ended has its reason on screen already, in the notice that says so.
  const told = signInEnded && refreshOutcome === 'fail' ? null : refreshOutcome
  const readQuietly = useRefreshToast(refreshing, told, reload)
  // While the server's first answer is on its way behind a saved copy, the refresh button turns and the banner waits:
  // on a connection that works it would fold in and out again within the second.
  // A sign-in that has ended is said by its own notice, with the way back in; the banner would blame the server.
  const banner = onCopy && !catchingUp && !signInEnded
  return {
    online,
    readOnly,
    banner,
    reading: refreshing || catchingUp,
    snapshotAt,
    contentRef,
    refresh,
    readQuietly,
    pullPx,
    isPulling,
  }
}

/** The month shown and the tab it is shown on. */
function useShellMonth(guardLeave: ReturnType<typeof useGuardLeave>) {
  const [month, setMonth] = useState<string | null>(null)
  // The header's month picker belongs to the shell, but on Transactions it drives the
  // list, and a selection there must not have the list changed under it. This is the
  // month the selection started in, held until it ends: with no month picked the header
  // follows the newest one, so a refresh or a transaction added for next month would
  // otherwise move the list to a month the locked arrows cannot leave.
  const [selectionMonth, setSelectionMonth] = useState<string | null>(null)
  // Counts the user's own month moves. The active month also changes on its own, when a
  // refresh brings in a newer month and none was picked, and only a user's move should
  // make Transactions show that month.
  const [monthNavigation, setMonthNavigation] = useState(0)
  const navigateMonth = (next: string) => {
    setMonth(next)
    setMonthNavigation((n) => n + 1)
  }
  const nav = useTabNavigation(guardLeave, navigateMonth)
  return { month, selectionMonth, setSelectionMonth, monthNavigation, navigateMonth, nav }
}

/** Whether the setup wizard is open, and whether it is the first run (nothing set up yet). */
function useOnboardingOpen(
  { source, model, account }: ReadyProps,
  readOnly: boolean,
) {
  const wanted = () => source.canWrite && !readOnly && needsOnboarding(model.dataset) && !isOnboardingSkipped(account)
  const [onboardingOpen, setOnboardingOpen] = useState(wanted)
  // The app can open on a saved copy, which is read-only, before the server's rows replace it: the setup is offered
  // the first time something can be changed, and not again when a connection comes and goes.
  const [offered, setOffered] = useState(!readOnly)
  if (!readOnly && !offered) {
    setOffered(true)
    if (wanted()) setOnboardingOpen(true)
  }
  // Captured once per wizard run rather than re-derived from `model.dataset`, since the
  // wizard's own setup adds categories/accounts as it goes — re-checking `needsOnboarding`
  // after it starts would flip this mid-run. Re-entry via "Run setup" in Settings always
  // sets this false; the initial auto-open (tenant had nothing yet) starts it true.
  const [onboardingFirstRun, setOnboardingFirstRun] = useState(() => needsOnboarding(model.dataset))
  return { onboardingOpen, setOnboardingOpen, onboardingFirstRun, setOnboardingFirstRun }
}

/**
 * The actions the screens are drawn with. For an account that may read and not write they are all there, and each asks
 * for the plans first (`gateWrites`), except where the app writes without a press of the person's to ask on: the tips,
 * the setup and what capture brought in, which get none, as in any read-only session. `own` is what those get.
 */
function useActionsHere(
  source: ReadyProps['source'],
  applyPatch: ReadyProps['applyPatch'],
  setModal: (state: ExpenseModalState) => void,
  readOnly: boolean,
  readAgain: () => void,
) {
  const { onCopy, barred } = useConnectivityState()
  const gate = barred && !onCopy
  const actions = useExpenseActions(source, applyPatch, setModal, readOnly && !gate, readAgain)
  const all = useMemo(() => (gate && actions ? gateWrites(actions) : actions), [gate, actions])
  return { all, own: gate ? undefined : actions }
}

export function ExpensesAppReady(props: ReadyProps) {
  const { source, model, applyPatch, viewMonth, account } = props
  const shell = useShellRefresh(props)
  const { readOnly, readQuietly } = shell
  const { showToast } = useToast()

  const [theme, setTheme] = useExpenseTheme()
  const guardLeave = useGuardLeave()
  const months = useShellMonth(guardLeave)
  const [modal, setModal] = useState<ExpenseModalState>(null)
  const onboarding = useOnboardingOpen(props, readOnly)
  const { all: actions, own } = useActionsHere(source, applyPatch, setModal, readOnly, readQuietly)
  // Once the first screen is up, and not before: on a first visit these would compete with the data for the network.
  useEffect(() => {
    prefetchTabs()
    prefetchTransactionModal()
  }, [])
  // By the time a session ends, a release can have replaced the files this page is made of, or the network be gone.
  const ownSignIn = useContext(SessionContext) !== null
  useEffect(() => {
    if (ownSignIn) signInAgainSheet.prefetch()
  }, [ownSignIn])

  const activeMonth = shownMonth(months.month, months.selectionMonth, model.months)
  useViewMonth(viewMonth, activeMonth)

  return (
    <ModelTips key={account ?? ''} model={model} actions={own}>
      <ReviewProvider model={model} actions={own} formOpen={modal !== null}>
        <ExpensesOnboarding
          open={onboarding.onboardingOpen}
          source={source}
          dataset={model.dataset}
          firstRun={onboarding.onboardingFirstRun}
          applyPatch={applyPatch}
          onAdd={() => own?.onAdd()}
          onClose={() => onboarding.setOnboardingOpen(false)}
        />
        <KeepPlace watch={`${readOnly} ${shell.banner}`} />
        <ExpensesShell
          {...props}
          shell={shell}
          months={months}
          activeMonth={activeMonth}
          actions={actions}
          theme={theme}
          onThemeChange={setTheme}
          showToast={showToast}
          onRunSetup={() => {
            clearOnboardingSkip(account)
            onboarding.setOnboardingFirstRun(false)
            onboarding.setOnboardingOpen(true)
          }}
        />
        <PresenceValue value={actions ? modal : null} exitMs={EXIT_MS.sheet}>
          {(shown) =>
            actions && (
              <ActiveTransactionModal modal={shown} actions={actions} model={model} onClose={() => setModal(null)} />
            )
          }
        </PresenceValue>
      </ReviewProvider>
    </ModelTips>
  )
}
