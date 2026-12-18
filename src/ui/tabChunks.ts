import { chunked } from './components/chunked'

// Tabs that are never the screen the app opens on, so out of the start-up bundle. `prefetchTabs` asks for them once the
// first screen is up, and the service worker precaches them for an offline start.
export const transactionsTab = chunked(
  () => import('./tabs/TransactionsTab'),
  (m) => m.TransactionsTab,
)
export const settingsTab = chunked(
  () => import('./tabs/SettingsTab'),
  (m) => m.SettingsTab,
)
// The two large ones, read the first time they are opened.
export const goalsTab = chunked(
  () => import('./tabs/goals/GoalsTab'),
  (m) => m.default,
)
export const analyticsTab = chunked(
  () => import('./tabs/AnalyticsTab'),
  (m) => m.default,
)

/** Asks for the chunks of the tabs drawn without a placeholder, so they are here before anyone opens one. */
export function prefetchTabs(): void {
  transactionsTab.prefetch()
  settingsTab.prefetch()
}
