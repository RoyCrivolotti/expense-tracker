import { useEffect } from 'react'
import type { ExpenseDataSource, LedgerSource } from '../data/dataSource'
import type { ExpenseData } from './useExpenseData'
import type { HubGrants } from '../hubNavItems'
import { LeaveGuardProvider } from './nav/LeaveGuardProvider'
import { prefetchOnboardingWizard } from './components/onboardingChunk'
import { AppLoadingScreen } from './components/AppLoadingScreen'
import { isOnboardingSkipped } from './onboarding/onboardingStorage'
import { AccountOwnerContext, forgetUnownedSettings } from './hooks/accountOwner'
import { ConnectivityProvider } from './hooks/ConnectivityProvider'
import { AssumedInflationContext } from './hooks/assumedInflationContext'
import { MarketVolatilityContext } from './hooks/marketVolatilityContext'
import { MoneyFormatProvider } from './hooks/MoneyFormatProvider'
import { ExpensesAppReady, type ReadyProps } from './ExpensesAppReady'
import type { StandIn } from './useLedgerOpen'
import { LedgerExpensesApp } from './LedgerExpensesApp'
import styles from './ExpensesApp.module.css'

export interface ExpensesAppProps {
  source: LedgerSource
  ownerAccess?: { pendingCount: number }
  /** Who is signed in, as the key of everything the browser keeps for them. Shown nowhere. */
  account?: string | undefined
  /** Their address, where there is one, to show in Settings. Never a key. */
  accountEmail?: string | null | undefined
  /** False for an account that may read and not write: the app is read-only with its data live, and says so. */
  mayWrite?: boolean | undefined
  hubGrants: HubGrants
  /**
   * Set while the server has not said who is signed in and `account` is the person a saved copy names: the app
   * shows that copy and reads nothing. `confirm` asks the server again, and resolves true when it names that person.
   */
  standIn?: StandIn | undefined
  /**
   * Set on a host of the app's own sign-in, where another tab can change who is signed in: a refresh asks the server
   * first, and reads the ledger only when the answer still names `account`.
   */
  confirm?: (() => Promise<boolean>) | undefined
  /** The server refused the person a read of the ledger, so whoever checks access should ask it what they may see. */
  onRefused?: (() => void) | undefined
}

/** The app over a ledger read in parts (`LedgerExpensesApp`), which is the only way it reads one. */
export function ExpensesApp(props: ExpensesAppProps) {
  const { canWrite } = props.source
  const { account } = props
  useEffect(() => {
    if (canWrite && !isOnboardingSkipped(account)) prefetchOnboardingWizard()
  }, [canWrite, account])
  return <LedgerExpensesApp {...props} view={ExpensesAppView} />
}

/** An error's message ends in a full stop only when someone wrote it as a sentence; a browser's or a server's often does not. */
const asSentence = (message: string) => (message.endsWith('.') ? message : `${message}.`)

/**
 * The app over data a hook has loaded (`useLedgerData`). Its source need not serve the ledger in parts: the screens
 * read the model they are given, and write through whatever the source has.
 */
export function ExpensesAppView({
  source,
  ownerAccess,
  account,
  accountEmail,
  mayWrite,
  hubGrants,
  data,
}: Omit<ExpensesAppProps, 'source'> & { source: ExpenseDataSource; data: ExpenseData }) {
  if (data.status === 'loading') return <AppLoadingScreen label="Loading expenses" />
  if (data.status === 'error' || !data.model) {
    return (
      <div className={styles.center} role="alert">
        <h1 className={styles.errorTitle}>Couldn&apos;t load expense data</h1>
        {data.error ? <p>{asSentence(data.error)}</p> : null}
        <button type="button" className={styles.retryButton} onClick={data.reload}>
          Try again
        </button>
      </div>
    )
  }

  return (
    <ExpensesAppLoaded
      source={source}
      model={data.model}
      applyPatch={data.applyPatch}
      reload={data.reload}
      refreshing={data.refreshing}
      refreshOutcome={data.refreshOutcome}
      mayWrite={mayWrite}
      fromCache={data.fromCache ?? false}
      catchingUp={data.catchingUp ?? false}
      {...(data.snapshotAt ? { snapshotAt: data.snapshotAt } : {})}
      {...(data.viewMonth ? { viewMonth: data.viewMonth } : {})}
      hydrating={data.hydrating ?? false}
      hubGrants={hubGrants}
      {...(ownerAccess ? { ownerAccess } : {})}
      account={account}
      accountEmail={accountEmail}
    />
  )
}
function ExpensesAppLoaded({
  source,
  model,
  applyPatch,
  reload,
  refreshing,
  refreshOutcome,
  mayWrite,
  fromCache,
  catchingUp,
  snapshotAt,
  viewMonth,
  hydrating,
  ownerAccess,
  account,
  accountEmail,
  hubGrants,
}: ReadyProps & { mayWrite?: boolean | undefined; fromCache: boolean; catchingUp: boolean; snapshotAt?: string }) {
  // What earlier builds kept on this device under keys that named no one cannot be told apart, so it is dropped.
  useEffect(() => {
    if (account) forgetUnownedSettings()
  }, [account])
  return (
    <AccountOwnerContext value={account}>
      <ConnectivityProvider
        mayWrite={mayWrite}
        fromCache={fromCache}
        catchingUp={catchingUp}
        {...(snapshotAt ? { snapshotAt } : {})}
      >
        <MoneyFormatProvider
          currencyCode={model.dataset.settings.currencyCode}
          numberLocale={model.dataset.settings.numberLocale}
        >
          <AssumedInflationContext.Provider value={model.dataset.settings.assumedInflation}>
            <MarketVolatilityContext.Provider value={model.dataset.settings.marketVolatility}>
              <LeaveGuardProvider>
                <ExpensesAppReady
                  source={source}
                  model={model}
                  applyPatch={applyPatch}
                  reload={reload}
                  refreshing={refreshing}
                  refreshOutcome={refreshOutcome}
                  {...(viewMonth ? { viewMonth } : {})}
                  hydrating={hydrating}
                  hubGrants={hubGrants}
                  {...(ownerAccess ? { ownerAccess } : {})}
                  account={account}
                  accountEmail={accountEmail}
                />
              </LeaveGuardProvider>
            </MarketVolatilityContext.Provider>
          </AssumedInflationContext.Provider>
        </MoneyFormatProvider>
      </ConnectivityProvider>
    </AccountOwnerContext>
  )
}
