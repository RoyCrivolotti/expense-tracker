import { StrictMode, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { StagingFrame } from 'folio-shell'
import { watchPageLeaving } from './boot/pageLeaving'
import { startUnderWorker } from './boot/underWorker'
import 'folio-shell/theme/tokens.css'
import './ui/theme.css'
import { initExpenseTheme } from './ui/hooks/expenseThemeInit'
import { ToastProvider } from './ui/hooks/ToastProvider'
import { PwaUpdatePrompt } from './ui/hooks/PwaUpdatePrompt'
import { lookForNewVersion } from './ui/hooks/lookForNewVersion'
import { reloadWhenWorkerReplaced } from './ui/hooks/reloadWhenWorkerReplaced'
import { reloadPageWhenNothingOpen } from './ui/hooks/reloadPage'
import { trackTypingFocus, trackUse } from './ui/hooks/updateReloadHold'
import { resolveSource } from './data/resolveSource'
import { ExpensesApp } from './ui/ExpensesApp'
import { AccessGate } from './ui/access/AccessGate'
import { forgetSignInMark } from './ui/access/signInAddress'
import { takeSignInArrival } from './ui/access/signInArrival'
import { OwnerAccessAdminScreen } from './ui/access/OwnerAccessAdminScreen'
import { allGroupsGranted } from './domain/accessGroups'
import { stagingProductionUrl } from './config/staging'
import { LazyViewportDebug } from './ui/debug/LazyViewportDebug'
import { ChunkBoundary } from './ui/components/ChunkBoundary'
import { AppUnavailable } from './ui/components/ChunkFallbacks'
import { WENT_WRONG } from './boot/startMessages'
import { OpeningScreen } from './ui/components/OpeningScreen'
import { markOpeningCoverUp } from './ui/hooks/openingCover'

const container = document.getElementById('root')
if (!container) throw new Error('Root element #root not found')
const root = createRoot(container)

initExpenseTheme()
// Before anything reads the address or loads the page again: a sign-in came back here with its mark still on it.
forgetSignInMark()

function renderApp(node: ReactNode) {
  // The opening screen is drawn after the app, so the header's opening is told before either renders to wait for it.
  markOpeningCoverUp()
  root.render(
    <StrictMode>
      <StagingFrame productionUrl={stagingProductionUrl}>
        <ToastProvider>
          <ChunkBoundary fallback={(retry) => <AppUnavailable message={WENT_WRONG} retry={retry} />}>
            <PwaUpdatePrompt />
            {node}
            <OpeningScreen />
          </ChunkBoundary>
          <LazyViewportDebug />
        </ToastProvider>
      </StagingFrame>
    </StrictMode>,
  )
}

function start() {
  // A sign-in's hand-over leaves the address before anything is asked of the server.
  takeSignInArrival()
  // Only a production build has a worker. Listening from the first line of the app, not from a component, so a worker that
  // takes over while the page is still starting is not missed.
  if (import.meta.env.PROD) {
    reloadWhenWorkerReplaced(navigator.serviceWorker, reloadPageWhenNothingOpen)
    lookForNewVersion(navigator.serviceWorker)
    trackTypingFocus()
    trackUse()
    watchPageLeaving(window, window.navigation)
  }

  void resolveSource().then((source) => {
    if (import.meta.env.DEV && window.location.pathname.startsWith('/access/admin')) {
      renderApp(<OwnerAccessAdminScreen />)
      return
    }

    const ownerAccess = import.meta.env.VITE_DOCS_CAPTURE ? { pendingCount: 1 } : undefined
    if (import.meta.env.DEV) {
      renderApp(
        <ExpensesApp source={source} hubGrants={allGroupsGranted()} {...(ownerAccess ? { ownerAccess } : {})} />,
      )
      return
    }

    renderApp(<AccessGate source={source} />)
  })
}

startUnderWorker(import.meta.env.PROD ? navigator.serviceWorker : undefined, start)
