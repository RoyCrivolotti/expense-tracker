/**
 * The walk `scripts/verify-fit.mjs` takes: every screen and sheet it opens on the demo instance, in order. Each
 * screen's `open` starts from the Dashboard with nothing open and ends with the screen showing; `scope` says whether
 * to measure the whole page or the sheet on top. A form names the field to focus for the keyboard case (`field`) and
 * its main button (`main`).
 *
 * `covers` names the source files a screen is the walk's visit to. `scripts/fit/screens.test.ts` fails when the app's
 * navigation gains a tab or section that no screen here opens, and when a file that draws a sheet is neither covered
 * here nor in `NOT_WALKED` with the reason.
 *
 * Adding a screen: write its steps with the helpers (`nav`, `tab`, `btn`, `dialog`), run
 * `FIT_SCREENS=<id> node scripts/verify-fit.mjs`, and fix what it finds rather than recording it.
 */

import { leaving } from '../stayLocal.mjs'

/**
 * @typedef {ReturnType<typeof import('../verify-fit.mjs').helpers>} H
 * @typedef {{
 *   id: string,
 *   scope: 'page' | 'dialog',
 *   open: (h: any) => Promise<void>,
 *   field?: (h: any) => any,
 *   main?: (h: any) => any,
 *   covers?: string[],
 *   nav?: string[],
 *   root?: (h: any) => any,
 *   reloadAfter?: boolean,
 * }} Screen
 */

const inDialog = (h) => h.topDialog()

/** @type {Screen[]} */
export const SCREENS = [
  // The five tabs and their sections. `nav` is the navigation the screen stands for, which the test matches.
  { id: 'dashboard', scope: 'page', nav: ['tab:Dashboard'], open: async (h) => h.nav('Dashboard') },
  { id: 'transactions', scope: 'page', nav: ['tab:Transactions'], open: async (h) => h.nav('Transactions') },
  ...['Overview', 'Spending', 'Cash'].map((section) => ({
    id: `analytics-${section.toLowerCase()}`,
    scope: /** @type {const} */ ('page'),
    nav: section === 'Overview' ? ['tab:Analytics', `analytics:${section}`] : [`analytics:${section}`],
    open: async (h) => {
      await h.nav('Analytics')
      await h.tab(section).click()
    },
  })),
  ...['Chart', 'Progress', 'Scenarios', 'Assumptions'].map((view) => ({
    id: `goals-${view.toLowerCase()}`,
    scope: /** @type {const} */ ('page'),
    nav: view === 'Chart' ? ['tab:Goals', `goals:${view}`] : [`goals:${view}`],
    open: async (h) => {
      await h.nav('Goals')
      await h.tab(view).click()
    },
  })),
  ...['Preferences', 'Setup', 'Account', 'Capture', 'Data'].map((section) => ({
    id: `settings-${section.toLowerCase()}`,
    scope: /** @type {const} */ ('page'),
    nav: section === 'Preferences' ? ['tab:Settings', `settings:${section}`] : [`settings:${section}`],
    open: async (h) => {
      await h.nav('Settings')
      await h.tab(section).click()
    },
  })),

  // Adding and editing a transaction.
  ...['Expense', 'Income', 'Invest', 'Withdraw', 'Refund'].map((type) => ({
    id: `add-${type.toLowerCase()}`,
    scope: /** @type {const} */ ('dialog'),
    covers: ['src/ui/components/Modal.tsx', 'src/ui/components/TransactionModal.tsx'],
    open: async (h) => {
      await h.btn('Add transaction').click()
      await h.dialog('New transaction').getByRole('radio', { name: type, exact: true }).click()
    },
    field: (h) => inDialog(h).getByRole('textbox', { name: /^Amount \(/ }),
    main: (h) => inDialog(h).getByRole('button', { name: 'Add transaction', exact: true }),
  })),
  {
    id: 'add-multiple',
    scope: 'dialog',
    open: async (h) => {
      await h.btn('Add transaction').click()
      await h.dialog('New transaction').getByRole('button', { name: 'Add multiple' }).click()
      await h.dialog('Add multiple transactions').waitFor()
    },
    field: (h) => inDialog(h).getByRole('textbox', { name: 'Amount', exact: true }).first(),
    main: (h) => inDialog(h).getByRole('button', { name: /^Add \d+ transactions?$/ }),
  },
  {
    id: 'add-installment-step',
    scope: 'dialog',
    open: async (h) => {
      await h.btn('Add transaction').click()
      await h.dialog('New transaction').getByRole('button', { name: 'No plan' }).click()
    },
  },
  {
    id: 'add-date-picker',
    scope: 'dialog',
    covers: ['src/ui/components/PopoverFrame.tsx'],
    open: async (h) => {
      await h.btn('Add transaction').click()
      await h.dialog('New transaction').getByRole('button', { name: 'Date', exact: true }).last().click()
      await h.dialog('Choose a date').waitFor()
    },
  },
  {
    id: 'add-flag-picker',
    scope: 'dialog',
    open: async (h) => {
      await h.btn('Add transaction').click()
      await h.dialog('New transaction').getByRole('button', { name: 'No flag' }).last().click()
      await h.dialog('Choose a flag').waitFor()
    },
  },
  {
    id: 'add-label-picker',
    scope: 'dialog',
    open: async (h) => {
      await h.btn('Add transaction').click()
      await h.dialog('New transaction').getByRole('button', { name: 'No labels' }).click()
      await h.dialog('Choose labels').waitFor()
    },
  },
  {
    id: 'edit-transaction',
    scope: 'dialog',
    open: async (h) => {
      await h.nav('Transactions')
      await h.page
        .getByRole('button', { name: /Weekly shop/ })
        .first()
        .click()
      await h.dialog('Edit transaction').waitFor()
    },
    field: (h) => inDialog(h).getByLabel('Description'),
    main: (h) => inDialog(h).getByRole('button', { name: 'Save changes' }),
  },
  {
    id: 'delete-transaction',
    scope: 'dialog',
    covers: ['src/ui/components/ConfirmSheet.tsx', 'src/ui/components/DeleteTransactionConfirm.tsx'],
    open: async (h) => {
      await h.nav('Transactions')
      await h.page
        .getByRole('button', { name: /Weekly shop/ })
        .first()
        .click()
      await h
        .dialog('Edit transaction')
        .getByRole('button', { name: /^Delete/ })
        .click()
      await h.dialog('Delete transaction?').waitFor()
    },
  },

  // The Transactions tab's sheets.
  {
    id: 'transactions-filters',
    scope: 'dialog',
    covers: ['src/ui/tabs/TxnFiltersSheet.tsx'],
    open: async (h) => {
      await h.nav('Transactions')
      await h.btn(/^Filters/).click()
    },
    field: (h) => inDialog(h).getByRole('textbox', { name: 'Minimum amount' }),
  },
  {
    id: 'transactions-edit-selected',
    scope: 'dialog',
    covers: ['src/ui/tabs/BulkEditSheet.tsx'],
    open: async (h) => {
      await h.nav('Transactions')
      await h.btn('Select').click()
      await h.page.locator('label').filter({ hasText: 'Weekly shop' }).first().click()
      await h.btn('Edit').click()
      await h.dialog('Edit selected').waitFor()
    },
    main: (h) => inDialog(h).getByRole('button', { name: 'Apply changes' }),
  },
  {
    id: 'transactions-selecting',
    scope: 'page',
    open: async (h) => {
      await h.nav('Transactions')
      await h.btn('Select').click()
      await h.page.locator('label').filter({ hasText: 'Weekly shop' }).first().click()
    },
  },
  {
    id: 'transactions-upcoming',
    scope: 'dialog',
    covers: ['src/ui/tabs/UpcomingListRow.tsx'],
    open: async (h) => {
      await h.nav('Transactions')
      await h.btn(/Electric bill.*Due/).click()
    },
  },
  {
    id: 'transactions-flagged',
    scope: 'dialog',
    covers: ['src/ui/tabs/ListShortcuts.tsx'],
    open: async (h) => {
      await h.nav('Transactions')
      await h.btn(/^Flagged, \d+ items?$/).click()
      await h.dialog('Flagged').getByText('Work travel', { exact: true }).first().click()
    },
  },
  {
    id: 'transactions-record-reimbursement',
    scope: 'dialog',
    covers: ['src/ui/tabs/RecordReimbursementSheet.tsx'],
    open: async (h) => {
      await h.nav('Transactions')
      await h.btn(/^Flagged, \d+ items?$/).click()
      await h.dialog('Flagged').getByText('Work travel', { exact: true }).first().click()
      await h.dialog('Flagged').getByRole('button', { name: 'Record reimbursement' }).first().click()
      await h.dialog('Record reimbursement').waitFor()
    },
    field: (h) => inDialog(h).getByLabel('Amount received'),
    main: (h) => inDialog(h).getByRole('button', { name: /^Record .*\d/ }),
  },
  {
    id: 'transactions-expense-report',
    scope: 'page',
    open: async (h) => {
      await h.nav('Transactions')
      await h.btn(/^Flagged, \d+ items?$/).click()
      await h.dialog('Flagged').getByText('Work travel', { exact: true }).first().click()
      await h.dialog('Flagged').getByRole('button', { name: 'Expense report' }).first().click()
      await h.btn('Download CSV').waitFor()
    },
    // The report is drawn over the page, not as a sheet: measured on its own, and the walk starts again after it.
    root: (h) => h.btn('Download CSV').locator('xpath=ancestor::div[contains(@class, "_overlay_")][1]'),
    reloadAfter: true,
  },
  {
    id: 'transactions-past-reports',
    scope: 'dialog',
    covers: ['src/ui/tabs/PastReportsModal.tsx'],
    open: async (h) => {
      await h.nav('Transactions')
      await h.btn(/^Flagged, \d+ items?$/).click()
      await h.dialog('Flagged').getByRole('button', { name: 'Past reports' }).click()
      await h.dialog('Past expense reports').waitFor()
    },
  },
  {
    id: 'transactions-flags',
    scope: 'dialog',
    covers: ['src/ui/definitions/FlagsModal.tsx'],
    open: async (h) => {
      await h.nav('Transactions')
      await h.btn(/^Flagged, \d+ items?$/).click()
      await h.dialog('Flagged').getByRole('button', { name: 'Manage flags' }).click()
      await h.dialog('Flags').waitFor()
    },
  },
  {
    id: 'transactions-new-flag',
    scope: 'dialog',
    open: async (h) => {
      await h.nav('Transactions')
      await h.btn(/^Flagged, \d+ items?$/).click()
      await h.dialog('Flagged').getByRole('button', { name: 'Manage flags' }).click()
      await h.dialog('Flags').getByRole('button', { name: '+ Add flag' }).click()
    },
    field: (h) => inDialog(h).getByLabel('Name', { exact: true }),
  },
  {
    id: 'transactions-plans',
    scope: 'dialog',
    open: async (h) => {
      await h.nav('Transactions')
      await h.btn('Plans').click()
      await h.dialog('Plans').waitFor()
    },
  },
  {
    id: 'transactions-installment-plans',
    scope: 'dialog',
    covers: ['src/ui/definitions/InstallmentPlansModal.tsx'],
    open: async (h) => {
      await h.nav('Transactions')
      await h.btn('Plans').click()
      await h.dialog('Plans').getByRole('button', { name: 'Manage plans' }).click()
      await h.dialog('Installment plans').waitFor()
    },
  },
  {
    id: 'transactions-edit-plan',
    scope: 'dialog',
    open: async (h) => {
      await h.nav('Transactions')
      await h.btn('Plans').click()
      await h.dialog('Plans').getByRole('button', { name: 'Manage plans' }).click()
      await h.dialog('Installment plans').getByRole('button', { name: 'Edit', exact: true }).first().click()
    },
    field: (h) => inDialog(h).getByLabel('Description'),
    main: (h) => inDialog(h).getByRole('button', { name: 'Save plan' }),
  },

  {
    id: 'transactions-batch-delete',
    scope: 'dialog',
    covers: ['src/ui/tabs/BatchDeleteConfirm.tsx'],
    open: async (h) => {
      await h.nav('Transactions')
      await h.btn('Select').click()
      await h.page.locator('label').filter({ hasText: 'Weekly shop' }).first().click()
      await h.btn('Delete').click()
      await h.page.getByRole('alertdialog').waitFor()
    },
  },
  {
    id: 'transactions-clear-group',
    scope: 'dialog',
    covers: ['src/ui/tabs/TransactionsTabSheets.tsx'],
    open: async (h) => {
      await h.nav('Transactions')
      await h.btn(/^Flagged, \d+ items?$/).click()
      await h.dialog('Flagged').getByText('Work travel', { exact: true }).first().click()
      await h.dialog('Flagged').getByRole('button', { name: 'Clear all in this group' }).first().click()
      await h.page.getByRole('alertdialog').waitFor()
    },
  },
  {
    id: 'transactions-delete-flag',
    scope: 'dialog',
    covers: ['src/ui/definitions/FlagFormActions.tsx'],
    open: async (h) => {
      await h.nav('Transactions')
      await h.btn(/^Flagged, \d+ items?$/).click()
      await h.dialog('Flagged').getByRole('button', { name: 'Manage flags' }).click()
      await h.dialog('Flags').getByRole('button', { name: 'Edit', exact: true }).first().click()
      await inDialog(h).getByRole('button', { name: 'Delete flag' }).click()
      await h.page.getByRole('alertdialog').waitFor()
    },
  },
  {
    id: 'add-discard',
    scope: 'dialog',
    covers: ['src/ui/components/transactionModalParts.tsx'],
    open: async (h) => {
      await h.btn('Add transaction').click()
      await h
        .dialog('New transaction')
        .getByRole('textbox', { name: /^Amount \(/ })
        .fill('12')
      await h.dialog('New transaction').getByRole('button', { name: 'Close', exact: true }).click()
      await h.page.getByRole('alertdialog').waitFor()
    },
  },

  // To review, with the invented payments verify-fit.mjs answers for it: a payment, the full list, and a payment the
  // server thinks may be one already in the list.
  {
    id: 'to-review',
    scope: 'dialog',
    open: async (h) => {
      const row = h.btn(/^Review Unnamed payment/).first()
      if (!(await row.isVisible()))
        await h.page
          .getByText(/^\d+ to review/)
          .first()
          .click()
      await row.click()
      await h.dialog('Review payment').waitFor()
    },
    field: (h) => inDialog(h).getByLabel('Description', { exact: true }),
    main: (h) => inDialog(h).getByRole('button', { name: /^Add/ }).last(),
  },
  {
    id: 'to-review-all',
    scope: 'dialog',
    covers: ['src/ui/capture/ReviewSheet.tsx', 'src/ui/capture/SameQuestion.tsx'],
    open: async (h) => {
      const all = h.btn(/^See all \d+$/)
      if (!(await all.isVisible()))
        await h.page
          .getByText(/^\d+ to review/)
          .first()
          .click()
      await all.click()
      await h.page.getByRole('dialog', { name: /^To review/ }).waitFor()
    },
  },
  {
    id: 'to-review-same',
    scope: 'dialog',
    covers: ['src/ui/capture/SameBlock.tsx'],
    open: async (h) => {
      const all = h.btn(/^See all \d+$/)
      if (!(await all.isVisible()))
        await h.page
          .getByText(/^\d+ to review/)
          .first()
          .click()
      await all.click()
      await h.btn(/^Review Example Utility/).click()
      await h.dialog('Review payment').waitFor()
    },
    field: (h) => inDialog(h).getByLabel('Description', { exact: true }),
    main: (h) => inDialog(h).getByRole('button', { name: /^Add/ }).last(),
  },

  // Statements, from Settings › Setup.
  {
    id: 'statement-payment',
    scope: 'dialog',
    covers: ['src/ui/components/StatementPaymentSheet.tsx'],
    open: async (h) => {
      await h.nav('Settings')
      await h.tab('Setup').click()
      await h.page
        .getByRole('button', { name: /^October 2026/ })
        .first()
        .click()
    },
  },

  // A month whose refunds come to more than its charges, which the demo has none of: its amount reads "Credit 185,01 €",
  // wider than any charge. The refund is added by hand, and stays until the page loads again.
  {
    id: 'dashboard-credit-month',
    scope: 'page',
    root: (h) => h.page.locator('[data-dash-section="statements"] > *').last(),
    open: async (h) => {
      await h.btn('Add transaction').click()
      const form = h.dialog('New transaction')
      await form.getByRole('radio', { name: 'Refund', exact: true }).click()
      await form.getByRole('textbox', { name: /^Amount \(/ }).fill('200')
      await form.getByRole('combobox', { name: 'Description', exact: true }).fill('Returned suitcase')
      await form.getByRole('combobox', { name: 'Account', exact: true }).selectOption({ label: 'Travel Credit' })
      await form.getByRole('button', { name: 'Add transaction', exact: true }).click()
      await form.waitFor({ state: 'detached' })
      await h.page
        .locator('[data-dash-section="statements"]')
        .getByText(/^Credit/)
        .waitFor()
    },
    reloadAfter: true,
  },

  // Analytics.
  {
    id: 'analytics-spending-detail',
    scope: 'dialog',
    covers: ['src/ui/analytics/spending/SpendingView.tsx'],
    open: async (h) => {
      await h.nav('Analytics')
      await h.tab('Spending').click()
      await h.page.locator('button[aria-expanded]').filter({ hasText: /€/ }).first().click()
    },
  },

  // Every state of the Analytics option chips, which must stay on one line on a phone: the words change with the
  // choice, so each is measured on its own, the row alone.
  ...[
    ['month', 'vs last month'],
    ['month', 'vs 3-mo avg'],
    ['month', 'vs last year'],
    ['year-to-date', null],
    ['12-months', null],
  ].flatMap(([period, compare], i, all) =>
    ['Committed', 'Paid only'].map((basis, j) => ({
      id: `analytics-chips-${period}${compare ? `-${compare.replace(/\W+/g, '-').replace(/^vs-/, '')}` : ''}-${basis === 'Committed' ? 'committed' : 'paid'}`,
      scope: /** @type {const} */ ('page'),
      root: (h) => h.page.locator('[class*="_filterRow_"]').first(),
      open: async (h) => {
        await h.nav('Analytics')
        const periodLabel = { month: 'Month', 'year-to-date': 'Year to date', '12-months': '12 months' }[period]
        await h.page.getByRole('combobox', { name: 'Period' }).selectOption({ label: periodLabel })
        if (compare) await h.page.getByRole('combobox', { name: 'Compare against' }).selectOption({ label: compare })
        await h.page.getByRole('combobox', { name: 'Spending basis' }).selectOption({ label: basis })
      },
      // The choice lasts while Analytics is open, so the walk starts again from a fresh page after the last one.
      ...(i === all.length - 1 && j === 1 ? { reloadAfter: true } : {}),
    })),
  ),

  // Goals.
  {
    id: 'goals-chart-full-screen',
    scope: 'dialog',
    covers: ['src/ui/tabs/goals/charts/SheetFrame.tsx'],
    open: async (h) => {
      await h.nav('Goals')
      await h.tab('Chart').click()
      await h.btn('Open the chart full screen').click()
    },
  },
  {
    id: 'goals-year-list',
    scope: 'dialog',
    covers: ['src/ui/tabs/goals/charts/yearList/YearListSheet.tsx'],
    open: async (h) => {
      await h.nav('Goals')
      await h.tab('Chart').click()
      await h.btn(/All figures$/).click()
    },
  },
  {
    id: 'goals-start-later',
    scope: 'dialog',
    covers: ['src/ui/tabs/goals/StartLaterSheet.tsx'],
    open: async (h) => {
      await h.nav('Goals')
      await h.tab('Scenarios').click()
      await h.btn(/^Start a copy later/).click()
    },
    field: (h) => inDialog(h).getByLabel('Name', { exact: true }),
    main: (h) => inDialog(h).getByRole('button', { name: 'Create scenario' }),
  },
  ...[
    ['goals-add-change', '+ Add a change'],
    ['goals-add-life-event', '+ Add life event'],
    ['goals-save-as-new', 'Save as new scenario…'],
  ].map(([id, button]) => ({
    id,
    scope: /** @type {const} */ ('page'),
    open: async (h) => {
      await h.nav('Goals')
      await h.tab('Scenarios').click()
      await h.unfold()
      await h.btn(button).click()
    },
  })),
  {
    id: 'goals-delete-scenario',
    scope: 'dialog',
    covers: ['src/ui/tabs/goals/ActiveScenarioHeader.tsx'],
    open: async (h) => {
      await h.nav('Goals')
      await h.tab('Scenarios').click()
      await h.btn('Delete').click()
      await h.page.getByRole('alertdialog').waitFor()
    },
  },
  {
    id: 'goals-discard',
    scope: 'dialog',
    covers: ['src/ui/tabs/goals/DiscardSheet.tsx'],
    open: async (h) => {
      await h.nav('Goals')
      await h.tab('Scenarios').click()
      await h.page.getByRole('textbox', { name: 'Scenario name' }).fill('Path A: Invest only, edited')
      await h.btn('Path B: House now').click()
      await h.page.getByRole('alertdialog').waitFor()
    },
  },
  {
    id: 'goals-delete-account',
    scope: 'dialog',
    covers: ['src/ui/tabs/goals/WealthAccountsManager.tsx'],
    open: async (h) => {
      await h.nav('Goals')
      await h.tab('Assumptions').click()
      await h.btn('Delete Broker').click()
      await h.page.getByRole('alertdialog').waitFor()
    },
  },
  {
    id: 'goals-delete-check-in',
    scope: 'dialog',
    covers: ['src/ui/tabs/goals/CheckinList.tsx'],
    open: async (h) => {
      await h.nav('Goals')
      await h.tab('Progress').click()
      await h.btn('Delete check-in').first().click()
    },
  },

  // Settings.
  {
    id: 'settings-capture-revoke',
    scope: 'dialog',
    covers: ['src/ui/settings/CaptureKeySetting.tsx'],
    open: async (h) => {
      await h.nav('Settings')
      await h.tab('Capture').click()
      await h
        .btn(/^Revoke /)
        .first()
        .click()
      await h.page.getByRole('alertdialog').waitFor()
    },
  },
  {
    id: 'settings-capture-disconnect',
    scope: 'dialog',
    covers: ['src/ui/settings/ConnectedPhones.tsx'],
    open: async (h) => {
      // The list stands in for the key card only where a shared shortcut is linked.
      await h.page.route('**/api/capture-status', (route) =>
        route.fulfill({
          json: {
            sources: [],
            malformed: 0,
            endpoint: null,
            shortcutUrl: null,
            connectShortcutUrl: 'https://www.icloud.com/shortcuts/example',
          },
        }),
      )
      // The longest name a key may have, with nowhere to break, and one to measure: a word split for want of room is a
      // fault by rule, so that the title holds the first is asked here.
      await h.page.route('**/api/capture-keys', (route) =>
        route.fulfill({
          json: {
            keys: ['m'.repeat(40), 'An iPhone with a name of forty letters'].map((label, i) => ({
              keyId: `k${i}`,
              label,
              createdAt: '2026-10-01T09:00:00Z',
              lastUsedAt: null,
            })),
          },
        }),
      )
      await h.nav('Settings')
      await h.tab('Capture').click()
      const sheet = h.page.getByRole('alertdialog')
      await h.btn(/^Disconnect m+$/).click()
      const past = await sheet.getByRole('heading').evaluate((title) => title.scrollWidth - title.clientWidth)
      if (past > 0) throw new Error(`a long name runs ${past}px past the title`)
      await sheet.getByRole('button', { name: 'Cancel' }).click()
      await sheet.waitFor({ state: 'detached' })
      await h.btn('Disconnect An iPhone with a name of forty letters').click()
      await sheet.waitFor()
      await h.page.unroute('**/api/capture-status')
      await h.page.unroute('**/api/capture-keys')
    },
  },
  {
    // With no address from the server, the steps ask for it, in a field of their own.
    id: 'settings-capture-by-hand',
    scope: 'page',
    root: (h) => h.page.locator('section', { hasText: 'Set up capture' }).last(),
    covers: ['src/ui/settings/CaptureSetupSetting.tsx'],
    open: async (h) => {
      await h.page.route('**/api/capture-status', (route) =>
        route.fulfill({
          json: { sources: [], malformed: 0, endpoint: null, shortcutUrl: null, connectShortcutUrl: null },
        }),
      )
      // An older shortcut's key, which has the list say to switch it off first.
      const used = {
        keyId: 'old',
        label: 'My phone',
        createdAt: '2026-10-01T09:00:00Z',
        lastUsedAt: '2026-10-14T09:00:00Z',
      }
      await h.page.route('**/api/capture-keys', (route) => route.fulfill({ json: { keys: [used] } }))
      await h.page.evaluate(() =>
        Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => 'iPhone' }),
      )
      await h.nav('Settings')
      await h.tab('Capture').click()
      await h.page.getByText('Paste it here').waitFor()
      await h.page.getByText('If an older shortcut on this iPhone').waitFor()
      await h.page.evaluate(() => delete navigator.userAgent)
      await h.page.unroute('**/api/capture-status')
      await h.page.unroute('**/api/capture-keys')
    },
    reloadAfter: true,
  },
  {
    // The card's three ways out of the app, each pressed, and Connect again after it: the links are stopped in the page
    // and have to be these.
    id: 'settings-capture-connect',
    scope: 'page',
    root: (h) => h.page.locator('section', { hasText: 'Bank payments, filled in for you' }).last(),
    covers: ['src/ui/settings/ConnectCard.tsx'],
    open: async (h) => {
      const shared = 'https://www.icloud.com/shortcuts/example'
      const key = { label: 'iPhone, 15 Oct', createdAt: '2026-10-15T09:00:00Z', lastUsedAt: null }
      // An older shortcut's, which has the card say to switch it off first: above the first button, then above the last.
      let keys = [{ ...key, keyId: 'old', lastUsedAt: '2026-10-14T09:00:00Z' }]
      const older = h.page.getByText('If an older shortcut on this iPhone')
      const answer = async () => {
        await h.page.getByText('Waiting for the shortcut').waitFor()
        keys = keys.map((k) => ({ ...k, lastUsedAt: '2026-10-15T09:01:00Z' }))
        await h.btn('Check again').click()
        await h.page.getByText('Connected, waiting for the first payment').waitFor()
      }
      await h.page.route('**/api/capture-status', (route) =>
        route.fulfill({
          json: { sources: [], malformed: 0, endpoint: null, shortcutUrl: null, connectShortcutUrl: shared },
        }),
      )
      await h.page.route('**/api/capture-keys', (route) => {
        if (route.request().method() === 'GET') return route.fulfill({ json: { keys } })
        const made = { ...key, keyId: `k${keys.length + 2}` }
        keys = [made, ...keys]
        return route.fulfill({ status: 201, json: { ...made, key: 'made up' } })
      })
      // The card is for a phone, and a browser on a computer says it is one.
      await h.page.evaluate(() =>
        Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => 'iPhone' }),
      )
      await h.nav('Settings')
      await h.tab('Capture').click()
      const before = h.page.url()
      // Throws where the page has no guard, so nothing is pressed that could open an app on this computer.
      await leaving(h.page)
      await older.waitFor()
      await h.page.getByRole('link', { name: 'Add to Shortcuts' }).click()
      await h.btn('Connect this iPhone').click()
      await answer()
      await h.btn('Connect again').click()
      await answer()
      await older.waitFor()
      await h.page.getByRole('link', { name: 'Add a bank' }).click()
      const { stopped, left } = await leaving(h.page)
      const connect = 'shortcuts://run-shortcut?name=Keel%20Capture&input=text&text=made%20up'
      const wanted = [shared, connect, connect, 'shortcuts://open-shortcut?name=Keel%20Capture']
      if (left.length || stopped.join(' ') !== wanted.join(' '))
        throw new Error(
          `the links stopped were ${stopped.join(' ')}, and what got past them ${left.join(' ') || 'nothing'}`,
        )
      if (h.page.url() !== before) throw new Error(`the page moved to ${h.page.url()}`)
      await h.page.evaluate(() => delete navigator.userAgent)
      await h.page.unroute('**/api/capture-status')
      await h.page.unroute('**/api/capture-keys')
    },
    reloadAfter: true,
  },
  {
    id: 'settings-capture-remove-card',
    scope: 'dialog',
    covers: ['src/ui/settings/CaptureCardsSetting.tsx'],
    open: async (h) => {
      await h.nav('Settings')
      await h.tab('Capture').click()
      await h
        .btn(/^Remove /)
        .first()
        .click()
      await h.page.getByRole('alertdialog').waitFor()
    },
  },
  {
    id: 'settings-month-start',
    scope: 'dialog',
    covers: ['src/ui/components/DayOfMonthPopover.tsx'],
    open: async (h) => {
      await h.nav('Settings')
      await h.btn(/Budget month starts on day/).click()
    },
  },
  {
    id: 'settings-new-category',
    scope: 'dialog',
    covers: ['src/ui/definitions/ConfigModal.tsx'],
    open: async (h) => {
      await h.nav('Settings')
      await h.tab('Setup').click()
      await h.btn('+ Add category').click()
    },
    field: (h) => inDialog(h).getByLabel('Name', { exact: true }),
    main: (h) => inDialog(h).getByRole('button', { name: 'Add category' }),
  },
  {
    id: 'settings-new-account',
    scope: 'dialog',
    open: async (h) => {
      await h.nav('Settings')
      await h.tab('Setup').click()
      await h.btn('+ Add account').click()
    },
    field: (h) => inDialog(h).getByLabel('Name', { exact: true }),
    main: (h) => inDialog(h).getByRole('button', { name: 'Add account' }),
  },
  {
    id: 'settings-edit-account',
    scope: 'dialog',
    open: async (h) => {
      await h.nav('Settings')
      await h.tab('Setup').click()
      await h.page.locator('button[class*="_editBtn_"]').first().click()
    },
    field: (h) => inDialog(h).getByLabel('Name', { exact: true }),
    main: (h) => inDialog(h).getByRole('button', { name: 'Save account' }),
  },
  {
    id: 'settings-opening-balances',
    scope: 'dialog',
    open: async (h) => {
      await h.nav('Settings')
      await h.tab('Setup').click()
      await h.btn('Edit balances').click()
    },
    field: (h) => inDialog(h).getByRole('textbox').first(),
    main: (h) => inDialog(h).getByRole('button', { name: 'Save balances' }),
  },
  {
    id: 'settings-move-and-delete',
    scope: 'dialog',
    covers: ['src/ui/components/ReassignDeleteSheet.tsx', 'src/ui/definitions/ConfigDeleteControl.tsx'],
    open: async (h) => {
      await h.nav('Settings')
      await h.tab('Setup').click()
      await h.page.locator('button[class*="_textEditBtn_"]').first().click()
      await inDialog(h).getByRole('button', { name: 'Delete category' }).click()
      await h.page.getByRole('alertdialog').waitFor()
    },
  },
  {
    id: 'settings-labels',
    scope: 'dialog',
    covers: ['src/ui/definitions/LabelsModal.tsx'],
    open: async (h) => {
      await h.nav('Settings')
      await h.tab('Setup').click()
      await h.btn('+ Add label').click()
    },
  },
  {
    id: 'settings-new-label',
    scope: 'dialog',
    open: async (h) => {
      await h.nav('Settings')
      await h.tab('Setup').click()
      await h.btn('+ Add label').click()
      await h.dialog('Labels').getByRole('button', { name: '+ Add label' }).click()
    },
    field: (h) => inDialog(h).getByLabel('Name', { exact: true }),
    main: (h) => inDialog(h).getByRole('button', { name: 'Add label' }),
  },
  {
    id: 'settings-delete-label',
    scope: 'dialog',
    covers: ['src/ui/definitions/LabelFormActions.tsx'],
    open: async (h) => {
      await h.nav('Settings')
      await h.tab('Setup').click()
      await h.btn('+ Add label').click()
      await h.dialog('Labels').getByRole('button', { name: '+ Add label' }).click()
      await inDialog(h).getByLabel('Name', { exact: true }).fill('Trip')
      await inDialog(h).getByRole('button', { name: 'Add label' }).click()
      await inDialog(h).getByRole('button', { name: 'Edit', exact: true }).first().click()
      await inDialog(h).getByRole('button', { name: 'Delete label' }).click()
      await h.page.getByRole('alertdialog').waitFor()
    },
    // The label it adds stays until the page loads again.
    reloadAfter: true,
  },
  {
    id: 'settings-guide',
    scope: 'dialog',
    covers: ['src/ui/guide/GuideSheet.tsx'],
    open: async (h) => {
      await h.nav('Settings')
      await h.tab('Setup').click()
      await h.btn('Open the guide').click()
    },
  },
  {
    id: 'settings-setup-again',
    scope: 'dialog',
    covers: ['src/ui/onboarding/OnboardingWizard.tsx', 'src/ui/onboarding/OnboardingWizardParts.tsx'],
    open: async (h) => {
      await h.nav('Settings')
      await h.tab('Setup').click()
      await h.btn('Run setup again').click()
    },
  },
]

/** Files that draw a sheet the walk does not open, each with the reason. */
export const NOT_WALKED = {
  'src/ui/access/SignInAgainSheet.tsx': 'Asks only when the sign-in has run out, and the dev server has no sign-in.',
  'src/ui/access/RemoveAccessQuestion.tsx':
    "On the owner's access page, a page of its own outside the app, which the demo instance does not open.",
  'src/ui/components/ChunkFallbacks.tsx': 'Shown only when a part of the app fails to download.',
  'src/ui/guide/GuideHost.tsx':
    'Its own sheet shows only when the guide fails to download; the guide itself is walked.',
  'src/ui/components/FarMonthConfirm.tsx':
    'Asks only when a date far from today is saved; it is a ConfirmSheet, walked as "Delete transaction?".',
  'src/ui/nav/LeaveSheet.tsx': "Asks only when the browser's own back would leave unsaved work; it is a ConfirmSheet.",
  'src/ui/tabs/goals/ProgressPane.tsx':
    'Its re-baseline question shows only when progress has drifted far from the plan, which the demo has not.',
  'src/ui/tabs/ReimbursementForm.tsx':
    'The sheet it draws asks only when the answer to a reimbursement was lost; it is a ConfirmSheet.',
  'src/ui/components/ReceiptOverlays.tsx':
    "The demo's one receipt hangs on a row the walk has not found in a few steps (its settled report lists none).",
  'src/ui/components/ReceiptViewer.tsx':
    'Opened from a receipt, which the walk does not reach (see ReceiptOverlays.tsx).',
  'src/ui/tabs/goals/desktop/ScenarioMenu.tsx': 'Only on screens 900px wide and up; the walk is at phone widths.',
  'src/ui/tabs/goals/desktop/ScenarioActions.tsx': 'Only on screens 900px wide and up; the walk is at phone widths.',
}
