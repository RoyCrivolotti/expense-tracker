import type { RefObject } from 'react'
import type { ExpenseModel } from './expenseModel'
import type { ExpenseActions } from './actions'
import type { ExpenseTheme } from './hooks/useExpenseTheme'
import type { HubGrants } from '../hubNavItems'
import { AppShell } from './nav/AppShell'
import type { TabId } from './nav/navItems'
import { PullToRefreshIndicator } from './components/PullToRefreshIndicator'
import { ExpensesOfflineBanner } from './components/ExpensesOfflineBanner'
import { SubscriptionSlot } from './subscription/SubscriptionSlot'
import { AppHeaderActions } from './components/AppHeaderActions'
import type { useTabNavigation } from './useTabNavigation'
import { MONTH_LOCKED_HINT } from './tabs/selectionLockHints'
import { TabPane, TabView } from './ExpensesTabView'
import { useDashboardColumns, useDashboardOpening } from './tabs/useDashboardColumns'

// Tabs whose last row needs no room to scroll clear of the add button: trim the large bottom dead zone.
// Analytics is not one of them, as its cards run to the bottom right corner where the button sits.
const COMPACT_FOOTER_TABS: ReadonlySet<TabId> = new Set(['goals', 'settings'])
const NO_PICKER_TABS: ReadonlySet<TabId> = new Set(['settings', 'goals'])
// Nobody adds a payment from these, and on Settings the round button would cover the rows' Edit buttons.
const NO_ADD_TABS: ReadonlySet<TabId> = new Set(['settings', 'goals'])

/** Only Transactions has a selection for the month to disturb. */
function monthLockedFor(
  tab: TabId,
  txnSelecting: boolean,
): boolean {
  return tab === 'transactions' && txnSelecting
}

/** What the shell is drawn from: the app's state, which `ExpensesAppReady` holds. */
export interface ExpensesShellProps {
  model: ExpenseModel
  hydrating: boolean
  ownerAccess?: { pendingCount: number } | undefined
  accountEmail?: string | null | undefined
  hubGrants: HubGrants
  refreshing: boolean
  shell: {
    online: boolean
    readOnly: boolean
    /** Whether the banner that says the data is a saved copy is shown. */
    banner: boolean
    /** A refresh is on its way: the user's, or the first read behind a saved copy. */
    reading: boolean
    snapshotAt?: string | undefined
    contentRef: RefObject<HTMLElement | null>
    refresh: () => void
    pullPx: number
    isPulling: boolean
  }
  months: {
    selectionMonth: string | null
    setSelectionMonth: (month: string | null) => void
    monthNavigation: number
    navigateMonth: (month: string) => void
    nav: ReturnType<typeof useTabNavigation>
  }
  activeMonth: string
  actions: ExpenseActions | undefined
  theme: ExpenseTheme
  onThemeChange: (next: ExpenseTheme) => void
  showToast: (message: string) => void
  onRunSetup: () => void
}

/** What the head of every tab says of the app as a whole: that it shows saved data, or where the subscription stands. */
function ShellBanner({
  shell: { online, banner, snapshotAt },
  tab,
  empty,
  openExport,
}: {
  shell: ExpensesShellProps['shell']
  tab: TabId
  empty: boolean
  /** Settings, Data, which has the export beside the import. */
  openExport: () => void
}) {
  return (
    <>
      <ExpensesOfflineBanner readOnly={banner} online={online} {...(snapshotAt ? { snapshotAt } : {})} />
      <SubscriptionSlot dashboard={tab === 'dashboard'} empty={empty} openExport={openExport} />
    </>
  )
}

/** The shell round the tab shown: the rail or bottom bar, the header with its month and refresh, and the tab's pane. */
export function ExpensesShell(props: ExpensesShellProps) {
  const { model, hydrating, ownerAccess, hubGrants, refreshing, shell, months, activeMonth, actions } = props
  const { online, reading, contentRef, refresh, pullPx, isPulling } = shell
  const { selectionMonth, setSelectionMonth, navigateMonth, nav } = months
  const { tab } = nav
  const holdMonthForSelection = (selecting: boolean) => {
    setSelectionMonth(selecting ? activeMonth : null)
  }
  const showPicker = !NO_PICKER_TABS.has(tab) && model.months.length > 0
  const settingsBadge = ownerAccess?.pendingCount ?? 0
  const dashboardColumns = useDashboardColumns()
  // The chart it opens on runs to the page's borders, so the page keeps clear of a notch at its side, as Goals does.
  const dashboardOpening = useDashboardOpening()
  return (
    <AppShell
      activeId={tab}
      onSelect={nav.selectTab}
      title="Keel"
      settingsBadge={settingsBadge}
      hubGrants={hubGrants}
      compactFooter={COMPACT_FOOTER_TABS.has(tab)}
      wide={tab === 'goals' || tab === 'analytics' || (tab === 'dashboard' && (dashboardColumns || dashboardOpening))}
      contentRef={contentRef}
      pullIndicator={<PullToRefreshIndicator pullPx={pullPx} isPulling={isPulling} refreshing={refreshing} />}
      banner={<ShellBanner shell={shell} tab={tab} empty={model.months.length === 0} openExport={nav.openImport} />}
      // Hidden while rows are selected: the selection bar sits in the same corner and
      // there is nothing to add a transaction for mid-batch-action anyway.
      {...(actions && !NO_ADD_TABS.has(tab) && selectionMonth === null ? { onAdd: actions.onAdd } : {})}
      headerRight={
        <AppHeaderActions
          months={model.months}
          activeMonth={activeMonth}
          onMonthChange={navigateMonth}
          showPicker={showPicker}
          pickerLocked={monthLockedFor(tab, selectionMonth !== null)}
          onLockedPickerPress={() => props.showToast(MONTH_LOCKED_HINT)}
          online={online}
          refreshing={reading}
          onRefresh={refresh}
          savedMonths={model.savedMonths}
        />
      }
    >
      <TabPane key={tab} hydrating={hydrating} month={activeMonth}>
        <TabView
          tab={tab}
          model={model}
          month={activeMonth}
          onMonthChange={navigateMonth}
          actions={actions}
          theme={props.theme}
          onThemeChange={props.onThemeChange}
          ownerAccess={ownerAccess}
          accountEmail={props.accountEmail}
          nav={nav}
          onTxnSelectModeChange={holdMonthForSelection}
          monthNavigation={months.monthNavigation}
          onRunSetup={props.onRunSetup}
        />
      </TabPane>
    </AppShell>
  )
}
