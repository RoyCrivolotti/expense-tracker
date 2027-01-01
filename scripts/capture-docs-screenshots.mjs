#!/usr/bin/env node
/**
 * Capture README screenshots from local dev (CSV mode + mocked access admin API).
 * Requires: npm install -D playwright && npx playwright install chromium
 */
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openingGone } from './openingGone.mjs'
import { stayLocal } from './stayLocal.mjs'
import { assertGoalsSecondaryTabsNoOverlap } from './verify-goals-mobile-tabs.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'docs/screenshots/gallery')
// Overridable because parallel worktrees each want their own dev server, and
// 5173 is routinely taken by whichever one started first.
const PORT = process.env.CAPTURE_PORT ?? '5173'
const BASE = `http://127.0.0.1:${PORT}`
const CAPTURE_DATE = '2026-10-15T12:00:00'

async function applyTheme(
  page,
  theme,
) {
  await page.addInitScript((selected) => {
    localStorage.setItem('exp-theme', selected)
    if (selected === 'system') document.documentElement.removeAttribute('data-exp-theme')
    else document.documentElement.setAttribute('data-exp-theme', selected)
  }, theme)
}

// The capture cards in Settings, Capture and the Dashboard's review card read their own routes, which the dev server
// does not have, so the pictures would show "Request failed (404)". These invented answers show a set-up phone instead.
const CAPTURE_ROUTES = {
  '/api/recommendations': { recommendations: [], next: null, openCount: 0 },
  '/api/capture-keys': {
    keys: [{ keyId: 'k1', label: 'My phone', createdAt: '2026-10-01T09:00:00Z', lastUsedAt: '2026-10-15T08:10:00Z' }],
  },
  '/api/capture-cards': {
    cards: [{ source: 'example-bank', digitsKind: 'card', digits: '1234', accountId: 1 }],
    waiting: [],
  },
  '/api/capture-templates': { templates: [] },
  '/api/capture-card-bills': { cardBills: [] },
  '/api/capture-status': {
    sources: [
      {
        source: 'example-bank',
        lastCaptureAt: '2026-10-15T08:10:00Z',
        received: 9,
        unrecognised: 0,
        diagnostics: {
          received: 31,
          recommended: 28,
          grouped: 1,
          unread: 2,
          addedAsIs: 20,
          edited: 4,
          linked: 2,
          dismissed: 1,
          open: 0,
          muted: 0,
        },
      },
    ],
    malformed: 0,
    endpoint: 'https://capture.example.com/push',
    shortcutUrl: null,
    connectShortcutUrl: 'https://www.icloud.com/shortcuts/example',
  },
}

async function answerCaptureRoutes(context) {
  await stayLocal(context)
  await context.route('**/api/**', (route) => {
    const body = CAPTURE_ROUTES[new URL(route.request().url()).pathname]
    return body ? route.fulfill({ json: body }) : route.continue()
  })
}

async function waitForServer(ms = 30000) {
  const start = Date.now()
  while (Date.now() - start < ms) {
    try {
      const res = await fetch(BASE)
      if (res.ok) return
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 400))
  }
  throw new Error('Dev server did not start')
}

function startDev() {
  return spawn('npm', ['run', 'dev', '--', '--host', '127.0.0.1', '--port', PORT], {
    cwd: ROOT,
    env: { ...process.env, DOCS_CAPTURE: '1' },
    stdio: 'ignore',
    detached: true,
  })
}

function stopDev(dev) {
  if (!dev.pid) return
  try {
    process.kill(-dev.pid, 'SIGTERM')
  } catch {
    try {
      dev.kill('SIGTERM')
    } catch {
      /* already exited */
    }
  }
}

/**
 * Settings opens on the System sub-tab, so "Manage access" is not on screen until the
 * Account preferences tab is selected. Before #85 split Settings into sub-tabs it was
 * on the one page, which is why this used to be a bare waitForSelector.
 */
async function openAccountSettings(page) {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Account', exact: true }).click()
  await page.waitForSelector('text=Manage access', { timeout: 15000 })
  await settleSettings(page)
}

/** Shoots only once the tab pill and the bottom bar have finished moving, so no picture catches them mid-slide. */
async function settleSettings(page) {
  await page.getByRole('tab', { selected: true }).first().waitFor()
  await page.waitForTimeout(500)
}

/** A screenshot tall enough for the whole Capture tab, then the window goes back to its size. */
async function shootTall(
  page,
  path,
  height,
) {
  const size = page.viewportSize()
  await page.setViewportSize({ width: size.width, height })
  await settleSettings(page)
  await page.screenshot({ path })
  await page.setViewportSize(size)
}

/** The Capture tab: setup steps, key, notifications and the cards read later. Its cards answer from CAPTURE_ROUTES. */
async function openCaptureSettings(page) {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Capture', exact: true }).click()
  await page.waitForSelector('text=Capture diagnostics', { timeout: 15000 })
  await settleSettings(page)
}

async function waitForAccessAdmin(page) {
  await page.waitForSelector('text=Access management', { timeout: 15000 })
  await page.waitForSelector('text=Revoke all', { timeout: 15000 })
  await page.waitForSelector('text=Financial documents', { timeout: 15000 })
  await openingGone(page)
}

async function waitForDashboard(page) {
  await page.waitForSelector('text=Recent activity', { timeout: 15000 })
  // The opening screen lies over the page a moment longer than its text takes to arrive.
  await openingGone(page)
  // Tab panes fade in over 120ms; shooting on selector match alone captures a greyed frame.
  await page.waitForFunction(() => {
    const pane = document.querySelector('[class*="tabPane"]')
    if (!pane) return true
    return parseFloat(getComputedStyle(pane).opacity) > 0.95
  })
  await page.waitForTimeout(150)
}

async function goToTransactions(page) {
  await page.getByRole('button', { name: 'Transactions' }).click()
  await page.waitForSelector('input[placeholder*="Description, notes or amount"]', { timeout: 15000 })
}

async function filtersExpanded(page) {
  return page.getByRole('button', { name: /Filters/ }).getAttribute('aria-expanded')
}

function filtersSheet(page) {
  return page.getByRole('dialog', { name: 'Filters' })
}

/**
 * The filters are a sheet, and its scrim covers the toggle, so the toggle only opens it.
 * Closing goes through the sheet's own Close button. The toggle's aria-expanded flips the
 * moment the sheet starts to leave, while the dialog outlives that for its exit, so the
 * wait is on the dialog rather than on the attribute.
 */
async function setFiltersExpanded(
  page,
  open,
) {
  const sheet = filtersSheet(page)
  if ((await filtersExpanded(page)) !== String(open)) {
    if (open) await page.getByRole('button', { name: /Filters/ }).click()
    else await sheet.getByRole('button', { name: 'Close', exact: true }).click()
  }
  await sheet.waitFor({ state: open ? 'visible' : 'detached' })
  await page.waitForTimeout(200)
}

async function setMonthLabel(
  page,
  monthName,
) {
  // The header writes the month twice, in full and short for a narrow screen, and May reads the same in both. The full
  // one comes first and is there at every width.
  const headerMonth = page
    .getByRole('banner')
    .getByText(new RegExp(`${monthName} 2026`))
    .first()
  for (let i = 0; i < 12; i++) {
    if (await headerMonth.isVisible()) return
    await page.getByRole('button', { name: 'Previous month' }).click()
    await page.waitForTimeout(150)
  }
  throw new Error(`Could not navigate to month: ${monthName}`)
}

async function captureTransactionsDefault(
  page,
  filename,
) {
  await page.goto(`${BASE}/`)
  await page.waitForSelector('text=Recent activity', { timeout: 15000 })
  await goToTransactions(page)
  await page.waitForSelector('text=Upcoming', { timeout: 15000 })
  await setMonthLabel(page, 'May')
  await setFiltersExpanded(page, false)
  await page.waitForSelector('text=Travel Credit statement', { timeout: 15000 })
  await page.waitForTimeout(300)
  await page.screenshot({ path: join(OUT, filename) })
}

/**
 * Expand every <details> on the page.
 *
 * Each flag group in the Flagged sheet is a collapsed <details>.
 * Chrome hides a closed one's content with content-visibility, so its buttons
 * fail Playwright's visibility check *and* drop out of the accessibility tree —
 * getByRole matches nothing even though getBoundingClientRect reports a real box.
 */
async function expandDetails(page) {
  await page.evaluate(() => {
    for (const d of document.querySelectorAll('details')) d.open = true
  })
  await page.waitForTimeout(250)
}

/** The report view's dismiss reads "Back"; Modal's reads "Close". */
async function closeOverlay(page) {
  for (const name of ['Back', 'Close']) {
    const button = page.getByRole('button', { name, exact: true }).first()
    if (await button.isVisible().catch(() => false)) {
      await button.click()
      await page.waitForTimeout(350)
      return
    }
  }
  throw new Error('No Back/Close control found on the open overlay')
}

/** The Flagged sheet, opened from its button above the list unless it is open already, with every flag open. */
async function openFlaggedSheet(page) {
  const sheet = page.getByRole('dialog', { name: 'Flagged' })
  if (!(await sheet.isVisible().catch(() => false))) {
    await page.getByRole('button', { name: /^Flagged, / }).click()
    await sheet.waitFor({ timeout: 15000 })
    await page.waitForTimeout(350)
  }
  await expandDetails(page)
  return sheet
}

async function captureFlagsAndReports(
  page,
  suffix,
) {
  await goToTransactions(page)
  let sheet = await openFlaggedSheet(page)
  await sheet.getByText('Manage flags').scrollIntoViewIfNeeded()
  await page.waitForTimeout(300)
  await page.screenshot({ path: join(OUT, `flagged-card-${suffix}.png`) })

  await sheet.getByRole('button', { name: 'Expense report' }).first().click()
  await page.waitForSelector('text=EXPENSE REPORT', { timeout: 15000 })
  await page.waitForTimeout(400)
  await page.screenshot({ path: join(OUT, `expense-report-${suffix}.png`) })
  await closeOverlay(page)

  sheet = await openFlaggedSheet(page)
  await sheet.getByRole('button', { name: 'Record reimbursement' }).first().click()
  await page.waitForSelector('text=Tick what this payment covers', { timeout: 15000 })
  await page.waitForTimeout(400)
  await page.screenshot({ path: join(OUT, `record-reimbursement-${suffix}.png`) })
  await closeOverlay(page)

  sheet = await openFlaggedSheet(page)
  await sheet.getByRole('button', { name: 'Past reports' }).first().click()
  await page.waitForTimeout(500)
  await page.screenshot({ path: join(OUT, `past-reports-${suffix}.png`) })
  await closeOverlay(page)
  // Back to the list for the captures that follow.
  if (await sheet.isVisible().catch(() => false)) await closeOverlay(page)
}

async function captureAnalyticsDesktop(page) {
  await page.getByRole('button', { name: 'Analytics' }).click()
  await page.waitForSelector('text=Spending baseline', { timeout: 15000 })
  await page.waitForTimeout(400)
  await page.screenshot({ path: join(OUT, 'analytics-desktop.png') })
  await page.getByRole('tab', { name: 'Spending' }).click()
  await page.waitForSelector('text=Tap a row to see more', { timeout: 15000 })
  await page.waitForTimeout(350)
  await page.screenshot({ path: join(OUT, 'analytics-spending-desktop.png') })
  await page.getByRole('tab', { name: 'Cash' }).click()
  await page.waitForSelector('text=Month close', { timeout: 15000 })
  await page.waitForTimeout(350)
  await page.screenshot({ path: join(OUT, 'analytics-cash-desktop.png') })
}

async function captureTransactionsMobile(m) {
  await captureTransactionsDefault(m, 'transactions-mobile.png')

  await setFiltersExpanded(m, true)
  await m.waitForTimeout(300)
  await m.screenshot({ path: join(OUT, 'transactions-mobile-filters.png') })

  await filtersSheet(m).locator('select').first().selectOption({ label: 'Groceries' })
  await setFiltersExpanded(m, false)
  await m.waitForSelector('text=Clear filters', { timeout: 15000 })
  await m.waitForTimeout(300)
  await m.screenshot({ path: join(OUT, 'transactions-mobile-active.png') })

  await m.getByRole('button', { name: 'Clear filters' }).click()
  await setMonthLabel(m, 'May')
  await setFiltersExpanded(m, false)
  await m.waitForSelector('button[aria-label="Go to latest budget month"]', { timeout: 15000 })
  await m.waitForTimeout(300)
  await m.screenshot({ path: join(OUT, 'transactions-mobile-past.png') })
}

async function goToGoals(page) {
  await page.goto(`${BASE}/`)
  await page.waitForSelector('text=Recent activity', { timeout: 15000 })
  await page.getByRole('button', { name: 'Goals', exact: true }).click()
  await page.waitForSelector('text=Invested portfolio projection', { timeout: 15000 })
  // The plan carries a "Current plan" tag in its name, so no exact match here. It is a tab on a
  // wide screen and a chip, which is a button, on a phone.
  await page
    .getByRole('tab', { name: /Path A: Invest only/ })
    .or(page.getByRole('button', { name: /Path A: Invest only/ }))
    .first()
    .waitFor({ timeout: 15000 })
  await page.waitForTimeout(500)
}

async function captureGoalsDesktop(page) {
  await goToGoals(page)
  await page.screenshot({ path: join(OUT, 'goals-desktop.png') })

  await page.getByText('What do these terms mean?').click()
  // The glossary ends the page, so what opens is under the fold: bring it up to the top.
  await page.getByText('What do these terms mean?').evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await page.waitForTimeout(250)
  await page.screenshot({ path: join(OUT, 'goals-desktop-explainer.png') })
  await page.getByText('What do these terms mean?').click()

  // The detail charts' heading goes just under the stuck bar of inputs, not behind it.
  await page.getByRole('heading', { name: 'Detailed charts' }).evaluate((heading) => {
    const bar = document.querySelector('[class*="leversBar"]')
    const under = bar ? bar.getBoundingClientRect().bottom : 0
    window.scrollTo(0, heading.getBoundingClientRect().top + window.scrollY - under - 16)
  })
  await page.waitForTimeout(350)
  await page.screenshot({ path: join(OUT, 'goals-desktop-charts.png') })

  // The inputs that are not in the bar, open under it, and the scenario's own menu.
  await goToGoals(page)
  await page.getByRole('button', { name: 'All inputs' }).click()
  await page.getByRole('region', { name: 'All inputs' }).waitFor()
  await page.waitForTimeout(350)
  await page.getByRole('region', { name: 'All inputs' }).evaluate((panel) => {
    const bar = document.querySelector('[class*="leversBar"]')
    const under = bar ? bar.getBoundingClientRect().bottom : 0
    window.scrollTo(0, panel.getBoundingClientRect().top + window.scrollY - under - 12)
  })
  await page.waitForTimeout(350)
  await page.screenshot({ path: join(OUT, 'goals-desktop-inputs.png') })

  await goToGoals(page)
  await page.getByRole('button', { name: 'Scenario options' }).click()
  await page.getByRole('dialog', { name: 'Scenario options' }).waitFor()
  await page.waitForTimeout(300)
  await page.screenshot({ path: join(OUT, 'goals-desktop-menu.png') })

  await goToGoals(page)
  // The two cards that replay the market do so once they are near the screen, and a full-page shot never
  // scrolls: walk down the page, so the shot has the spread card and the odds line, and back up.
  await page.evaluate(async () => {
    for (let y = 0; y < document.documentElement.scrollHeight; y += 500) {
      window.scrollTo(0, y)
      await new Promise((resolve) => setTimeout(resolve, 150))
    }
  })
  await page.getByRole('table', { name: 'When the runs first reach each amount' }).waitFor({ timeout: 15000 })
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.waitForTimeout(400)
  await page.screenshot({ path: join(OUT, 'goals-desktop-full.png'), fullPage: true })

  await captureGoalsProgressAndAssumptions(page, 'desktop', true)
}

/** The Progress and Assumptions views; `fullPage` for desktop, the top of the view on a phone. */
async function captureGoalsProgressAndAssumptions(
  page,
  suffix,
  fullPage,
) {
  await page.getByRole('tab', { name: 'Progress', exact: true }).click()
  await page.waitForSelector('text=Net worth over time', { timeout: 15000 })
  await page.waitForTimeout(400)
  await page.screenshot({ path: join(OUT, `goals-${suffix}-progress.png`), fullPage })

  await page.getByRole('tab', { name: 'Assumptions', exact: true }).click()
  await page.waitForSelector('text=Wealth accounts', { timeout: 15000 })
  await page.waitForTimeout(300)
  await page.screenshot({ path: join(OUT, `goals-${suffix}-assumptions.png`), fullPage })
}

/** The phone's Scenarios view as it first opens: the pinned chart and chips, and the first section under them. */
async function captureGoalsAdjust(page) {
  await page.getByRole('tab', { name: 'Scenarios', exact: true }).click()
  await page.waitForSelector('#goals-adjust-stack', { timeout: 15000 })
  // Opening Scenarios scrolls to its first section on the next frame.
  await page.waitForTimeout(500)
  await page.screenshot({ path: join(OUT, 'goals-mobile-adjust.png') })
}

const GOALS_MOBILE_VIEWS = [
  { label: 'Composition', file: 'composition' },
  { label: 'Milestones', file: 'milestones' },
  { label: 'FI', file: 'fire' },
  { label: 'Rent vs buy', file: 'rent' },
  { label: 'Investing', file: 'savings' },
]

async function captureGoalsMobile(page) {
  await goToGoals(page)
  await assertGoalsSecondaryTabsNoOverlap(page)
  await page.screenshot({ path: join(OUT, 'goals-mobile.png') })

  await page.getByText('What do these terms mean?').click()
  // On a phone the glossary is below the charts and controls, so what opens is under the fold:
  // bring it up under the view row.
  await page.getByText('What do these terms mean?').evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await page.waitForTimeout(250)
  await page.screenshot({ path: join(OUT, 'goals-mobile-explainer.png') })
  await page.getByText('What do these terms mean?').click()

  // Not scrollIntoViewIfNeeded: that counts anything inside the viewport as visible, even a
  // chip the fixed tab bar covers, and on a phone this chip can sit exactly there. Centring
  // it always scrolls, clear of the tab bar and of anything sticky at the top.
  await page
    .getByRole('button', { name: 'Path B: House now', exact: true })
    .evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await page.waitForTimeout(350)
  await page.screenshot({ path: join(OUT, 'goals-mobile-scenarios.png') })

  for (const view of GOALS_MOBILE_VIEWS) {
    await page.getByRole('radio', { name: view.label }).click()
    // The picker is below the scenarios on a phone: bring it, and the chart under it, up.
    await page
      .getByRole('radiogroup', { name: 'Secondary chart view' })
      .evaluate((el) => el.scrollIntoView({ block: 'start' }))
    await page.waitForTimeout(450)
    await page.screenshot({ path: join(OUT, `goals-mobile-${view.file}.png`) })
  }

  await page.evaluate(() => window.scrollTo(0, 0))
  await captureGoalsProgressAndAssumptions(page, 'mobile', false)
  await captureGoalsAdjust(page)
}

async function capture() {
  const { chromium } = await import('playwright')
  mkdirSync(OUT, { recursive: true })
  // CHROMIUM_PATH: use a preinstalled browser where Playwright's own download is unavailable.
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
  const desktopDark = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    colorScheme: 'dark',
    reducedMotion: 'reduce',
  })
  const mobileDark = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
  })
  const desktopLight = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    colorScheme: 'light',
    reducedMotion: 'reduce',
  })
  // The pages read today's date (the open month, the pace clock, "last month"), so a
  // gallery captured on another day came out different. A fixed date, inside the demo
  // data's last month, makes a re-run reproduce the same pictures.
  const captureDate = new Date(process.env.CAPTURE_DATE ?? CAPTURE_DATE)
  for (const context of [desktopDark, mobileDark, desktopLight]) {
    await context.clock.setFixedTime(captureDate)
    await answerCaptureRoutes(context)
  }

  const d = await desktopDark.newPage()
  await applyTheme(d, 'dark')
  await d.goto(`${BASE}/`)
  await waitForDashboard(d)
  await d.screenshot({ path: join(OUT, 'dashboard-desktop.png') })

  await captureTransactionsDefault(d, 'transactions-desktop.png')

  await captureFlagsAndReports(d, 'desktop')

  await captureAnalyticsDesktop(d)

  await captureGoalsDesktop(d)

  await openAccountSettings(d)
  await d.waitForTimeout(300)
  await d.screenshot({ path: join(OUT, 'settings-desktop.png') })
  await openCaptureSettings(d)
  await shootTall(d, join(OUT, 'settings-capture-desktop.png'), 1700)

  await d.goto(`${BASE}/access/admin`)
  await waitForAccessAdmin(d)
  await d.screenshot({ path: join(OUT, 'access-admin-desktop.png') })

  const light = await desktopLight.newPage()
  await applyTheme(light, 'light')
  await light.goto(`${BASE}/`)
  await waitForDashboard(light)
  await light.screenshot({ path: join(OUT, 'dashboard-desktop-light.png') })

  const m = await mobileDark.newPage()
  await applyTheme(m, 'dark')
  await captureTransactionsMobile(m)

  await m.goto(`${BASE}/`)
  await waitForDashboard(m)
  await m.screenshot({ path: join(OUT, 'dashboard-mobile.png') })

  await m.getByRole('button', { name: 'Analytics' }).click()
  await m.waitForSelector('text=Spending baseline', { timeout: 15000 })
  await m.waitForTimeout(300)
  await m.screenshot({ path: join(OUT, 'analytics-mobile.png') })
  await m.getByRole('tab', { name: 'Spending' }).click()
  await m.waitForSelector('text=Tap a row to see more', { timeout: 15000 })
  await m.waitForTimeout(300)
  await m.screenshot({ path: join(OUT, 'analytics-spending-mobile.png') })
  await m.getByRole('tab', { name: 'Cash' }).click()
  await m.waitForSelector('text=Month close', { timeout: 15000 })
  await m.waitForTimeout(350)
  await m.screenshot({ path: join(OUT, 'analytics-cash-mobile.png') })

  await captureFlagsAndReports(m, 'mobile')

  await captureGoalsMobile(m)

  await openAccountSettings(m)
  await m.screenshot({ path: join(OUT, 'settings-mobile.png') })
  await openCaptureSettings(m)
  await shootTall(m, join(OUT, 'settings-capture-mobile.png'), 2600)

  await m.goto(`${BASE}/access/admin`)
  await waitForAccessAdmin(m)
  await m.screenshot({ path: join(OUT, 'access-admin-mobile.png') })

  await browser.close()
}

const dev = startDev()
try {
  await waitForServer()
  await capture()
  console.log(`Screenshots written to ${OUT}`)
} finally {
  stopDev(dev)
}
