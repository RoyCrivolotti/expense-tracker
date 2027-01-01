/**
 * Read-only CSV data with canWrite enabled for README screenshot capture.
 * Mutations resolve immediately and are not persisted.
 */
import type {
  Account,
  AccountStatement,
  CashActual,
  Category,
  ExpenseDataset,
  Flag,
  ExpenseSettings,
  GoalScenario,
  InstallmentPlan,
  Label,
  Transaction,
  TransactionAttachment,
} from '../types'
import type { LedgerSource, NewAccount, NewCategory, NewGoalScenario, NewTransaction } from './dataSource'
import { defaultExpenseSettings } from '../domain/engine/defaults'
import { withoutSettlement } from '../domain/engine/flagGroups'
import { withoutEmptiedPlans } from '../domain/engine/installments'
import { parseDemoFixture } from './csvDataSource'
import { byApiOrder } from '../domain/ledger'
import { type HeldDataset, inMemoryLedgerParts } from './inMemoryLedgerParts'
import { enrichDocsCaptureDataset } from './docsCaptureDemo'
import { applyAutoLabelToFlagged, withAutoLabel } from './docsCaptureLabels'
import { docsCaptureGoalScenarios } from './docsCaptureGoalScenarios'
import { docsCapturePaymentWithPlan, docsCapturePlanForPayment, docsCapturePlanWrites } from './docsCapturePlans'
import { docsCaptureWealthAccounts, docsCaptureWealthCheckins, docsCaptureWealthWrites } from './docsCaptureWealth'

let nextId = 900_000
let nextFlagId = 970_100
let nextLabelId = 990_100
let nextAttachmentId = 960_100

const planState = () => ({ plans: loadedPlans, rows: loaded })

function stubTxn(input: NewTransaction): Transaction {
  nextId += 1
  const { planId, flagId, ...rest } = input
  return {
    ...rest,
    ...(planId != null ? { planId } : {}),
    ...(flagId != null ? { flagId } : {}),
    id: nextId,
    cancelled: false,
    status: 'posted',
  }
}

/**
 * The rows handed out by the last `loadDocsCaptureDataset`.
 *
 * Every other mutation here can answer from its input alone, but a *patch*
 * cannot: returning a stub built from the patch replaces the real row with one
 * that has lost its flag, its amount and everything else the patch did not
 * mention. Recording a reimbursement against the capture source looked like it
 * had done nothing for exactly that reason.
 */
let loaded: Transaction[] = []
let loadedFlags: Flag[] = []
let loadedLabels: Label[] = []
let loadedAttachments: TransactionAttachment[] = []
let loadedPlans: InstallmentPlan[] = []
let loadedSettings: ExpenseSettings = defaultExpenseSettings()
/** The scenarios as the page has them: the seeded ones, and any made or changed since the last `loadDocsCaptureDataset`. */
let loadedScenarios: GoalScenario[] = []

/**
 * What the ledger parts are cut from: the last `loadDocsCaptureDataset` with the rows, flags, labels, settings and scenarios
 * as the page has changed them. Every mutation above replaces one of those with a new value and never
 * edits one in place, so a different value is the sign that the ledger moved and the revision follows it.
 */
let baseline: ExpenseDataset | undefined
let seenState: unknown[] = []
let stateRevision = 0

async function heldDataset(): Promise<HeldDataset> {
  baseline ??= await loadDocsCaptureDataset()
  const state = [loaded, loadedFlags, loadedLabels, loadedAttachments, loadedPlans, loadedSettings, loadedScenarios]
  if (state.some((value, i) => value !== seenState[i])) {
    seenState = state
    stateRevision += 1
  }
  return {
    dataset: {
      ...baseline,
      transactions: loaded,
      flags: loadedFlags,
      labels: loadedLabels,
      attachments: loadedAttachments,
      installmentPlans: loadedPlans,
      settings: loadedSettings,
      goalScenarios: loadedScenarios,
    },
    revision: `capture-${stateRevision}`,
  }
}

/**
 * The whole seeded ledger, which also puts the page back to its seeded state. The source below serves the ledger in
 * parts, cut from this.
 */
export function loadDocsCaptureDataset(): Promise<ExpenseDataset> {
  return Promise.resolve(parseDemoFixture()).then((dataset) => {
    const enriched = enrichDocsCaptureDataset({
      ...dataset,
      goalScenarios: docsCaptureGoalScenarios(),
      wealthAccounts: docsCaptureWealthAccounts(),
      wealthCheckins: docsCaptureWealthCheckins(),
    })
    loaded = [...enriched.transactions].sort(byApiOrder)
    loadedFlags = enriched.flags
    loadedLabels = enriched.labels
    loadedAttachments = enriched.attachments
    loadedPlans = enriched.installmentPlans
    loadedSettings = enriched.settings
    loadedScenarios = enriched.goalScenarios
    baseline = enriched
    return { ...enriched, transactions: loaded }
  })
}

/** The rows after a write, and the plans with them: a card's plan goes with its last payment, as the API has it. */
function replaceRows(rows: Transaction[]): void {
  const left = withoutEmptiedPlans(loadedPlans, baseline?.accounts ?? [], loaded, rows)
  loadedPlans = left.plans
  loaded = left.transactions
}

/**
 * What the API's delete does to the ledger: the rows go with their receipts, and anything a deleted reimbursement
 * covered is owed again. Answers how many of `ids` were there to delete, as the bulk route does.
 */
function removeTransactions(ids: number[]): number {
  const gone = new Set(ids.filter((id) => loaded.some((t) => t.id === id)))
  if (gone.size === 0) return 0
  const released = (t: Transaction) => (t.settledBy !== undefined && gone.has(t.settledBy) ? withoutSettlement(t) : t)
  replaceRows(loaded.filter((t) => !gone.has(t.id)).map(released))
  loadedAttachments = loadedAttachments.filter((a) => !gone.has(a.transactionId))
  return gone.size
}

export const docsCaptureDataSource: LedgerSource = {
  canWrite: true,
  ...inMemoryLedgerParts(heldDataset),
  // Registered in `loaded`, not just returned: a same-session follow-up call that
  // looks the new row up by id (setTransactionLabels, then an immediate edit)
  // found nothing here before this, and silently no-opped against a row `loaded`
  // had never heard of.
  createTransaction(input) {
    const txn = withAutoLabel(stubTxn(input), loadedFlags)
    loaded = [...loaded, txn]
    return Promise.resolve(txn)
  },
  createTransactions(inputs) {
    const created = inputs.map((input) => withAutoLabel(stubTxn(input), loadedFlags))
    loaded = [...loaded, ...created]
    return Promise.resolve(created)
  },
  // stubTxn always mints a fresh id, which is right for a create but wrong for a patch:
  // the caller replaces the row whose id matches what comes back (see
  // patchAfterTransactionUpdate), and a stub's new id matches nothing, so the edit
  // silently no-ops on screen. Merged onto the real row instead, same as the bulk path.
  updateTransaction(
    id,
    patch,
  ) {
    const existing = loaded.find((t) => t.id === id)
    const merged = existing
      ? ({ ...existing, ...patch } as Transaction)
      : stubTxn({ ...patch, id } as NewTransaction & { id: number })
    const withLabel = withAutoLabel(merged, loadedFlags)
    replaceRows(loaded.map((t) => (t.id === id ? withLabel : t)))
    return Promise.resolve(withLabel)
  },
  createTransactionWithPlan: docsCapturePaymentWithPlan(() => docsCaptureDataSource),
  addPlanToTransaction: docsCapturePlanForPayment(() => docsCaptureDataSource),
  // Was missing entirely, so anything routed through the bulk path — the
  // bulk-edit sheet, and recording a reimbursement — threw
  // "not a function" against the capture source.
  updateTransactions(
    ids,
    patch,
  ) {
    const byId = new Map(loaded.map((t) => [t.id, t]))
    const transactions = ids.map((id) => {
      const existing = byId.get(id)
      // Merged onto the real row, not rebuilt from the patch: the caller
      // replaces its copy with what comes back, so a rebuilt row would drop
      // every field the patch did not mention.
      const merged = existing
        ? ({ ...existing, ...patch } as Transaction)
        : stubTxn({ ...patch, id } as NewTransaction & { id: number })
      return withAutoLabel(merged, loadedFlags)
    })
    loaded = loaded.map((t) => transactions.find((u) => u.id === t.id) ?? t)
    return Promise.resolve({ updated: transactions.length, transactions })
  },
  // Removed from `loaded`, not just answered: in ledger mode the page reads the month back after a write, and a row
  // still here came straight back into the list under "Transaction deleted".
  deleteTransaction(id) {
    removeTransactions([id])
    return Promise.resolve()
  },
  deleteTransactions(ids) {
    const deleted = removeTransactions(ids)
    return Promise.resolve({ deleted, requested: ids.length })
  },
  // Registered in `loadedAttachments`, same reason as createTransaction: the receipts list is read back from here.
  uploadAttachment(transactionId) {
    nextAttachmentId += 1
    const attachment: TransactionAttachment = {
      id: nextAttachmentId,
      transactionId,
      contentType: 'image/jpeg',
      byteSize: 180_000,
      createdAt: '2026-05-01T09:00:00Z',
      hasThumb: true,
    }
    loadedAttachments = [...loadedAttachments, attachment]
    return Promise.resolve(attachment)
  },
  deleteAttachment(id) {
    loadedAttachments = loadedAttachments.filter((a) => a.id !== id)
    return Promise.resolve()
  },
  // Registered in loadedFlags, same reason as createTransaction: a same-session
  // updateFlag against the id this returns (the auto-label editor's very next
  // step) needs a real row to merge its partial patch onto.
  createFlag(input) {
    nextFlagId += 1
    const { autoLabelId, ...rest } = input
    const flag: Flag = { ...rest, id: nextFlagId, ...(autoLabelId != null ? { autoLabelId } : {}) }
    loadedFlags = [...loadedFlags, flag]
    return Promise.resolve(flag)
  },
  // Merged onto the real row, not rebuilt from the patch: updateFlag(id, {
  // autoLabelId }) is a genuinely partial patch (the auto-label editor sends
  // nothing else), and a stub built from the patch alone came back named
  // "Flag" — this file's own updateTransaction comment describes exactly
  // this failure mode.
  updateFlag(
    id,
    patch,
  ) {
    const existing = loadedFlags.find((f) => f.id === id)
    const { autoLabelId, ...rest } = patch
    const merged: Flag = existing
      ? { ...existing, ...rest, id }
      : {
          id,
          name: patch.name ?? 'Flag',
          color: patch.color ?? '#6366f1',
          reimbursable: patch.reimbursable ?? true,
          sortOrder: patch.sortOrder ?? 0,
          active: patch.active ?? true,
          ...(patch.description ? { description: patch.description } : {}),
        }
    // null is how the editor clears it; absent leaves whatever the merge above
    // already carried forward.
    if (autoLabelId !== undefined) {
      if (autoLabelId == null) delete merged.autoLabelId
      else merged.autoLabelId = autoLabelId
    }
    loadedFlags = loadedFlags.map((f) => (f.id === id ? merged : f))
    // Retroactive: mirrors dbFlags.ts's updateFlag applying the auto-label to
    // every transaction already carrying this flag, the moment it's configured.
    if (autoLabelId != null) loaded = applyAutoLabelToFlagged(loaded, id, autoLabelId)
    return Promise.resolve(merged)
  },
  deleteFlag() {
    return Promise.resolve({ unflagged: 0 })
  },
  // Registered in loadedLabels, same reason as createFlag: a same-session
  // updateLabel or setTransactionLabels against the id this returns needs a
  // real row to merge its partial patch onto.
  createLabel(input) {
    nextLabelId += 1
    const label: Label = { ...input, id: nextLabelId }
    loadedLabels = [...loadedLabels, label]
    return Promise.resolve(label)
  },
  // Merged onto the real row, not rebuilt from the patch: a rename sends only
  // { name }, and a stub built from the patch alone silently reset sortOrder
  // to 0 — the same failure mode updateFlag's own comment describes.
  updateLabel(
    id,
    patch,
  ) {
    const existing = loadedLabels.find((l) => l.id === id)
    const merged: Label = existing
      ? { ...existing, ...patch, id }
      : {
          id,
          name: patch.name ?? 'Label',
          color: patch.color ?? '#6366f1',
          sortOrder: patch.sortOrder ?? 0,
          active: patch.active ?? true,
          ...(patch.description ? { description: patch.description } : {}),
        }
    loadedLabels = loadedLabels.map((l) => (l.id === id ? merged : l))
    return Promise.resolve(merged)
  },
  deleteLabel() {
    return Promise.resolve({ unlabeled: 0 })
  },
  // Merged onto the real row, same reason as updateTransaction above: a
  // transaction built from labelIds alone would come back having lost its
  // amount, its category, everything else the caller's optimistic patch relies on.
  setTransactionLabels(
    transactionId,
    labelIds,
  ) {
    const existing = loaded.find((t) => t.id === transactionId)
    if (!existing) return Promise.reject(new Error('Transaction not found'))
    const merged: Transaction = { ...existing, labelIds }
    loaded = loaded.map((t) => (t.id === transactionId ? merged : t))
    return Promise.resolve(merged)
  },
  setStatementPaid(
    accountId,
    yearMonth,
    paid,
    paidOn,
  ) {
    const row: AccountStatement = {
      accountId,
      yearMonth,
      paid,
      ...(paid && paidOn ? { paidOn } : {}),
    }
    return Promise.resolve(row)
  },
  setCashActual(
    yearMonth,
    actualCashCents,
  ) {
    if (actualCashCents === null) return Promise.resolve(null)
    const row: CashActual = { yearMonth, actualCashCents }
    return Promise.resolve(row)
  },
  createCategory(input: NewCategory) {
    nextId += 1
    const row: Category = { ...input, id: nextId, active: input.active ?? true }
    return Promise.resolve(row)
  },
  updateCategory(
    id,
    patch,
  ) {
    const row: Category = {
      id,
      name: patch.name ?? 'Category',
      monthlyBudgetCents: patch.monthlyBudgetCents ?? 0,
      sortOrder: patch.sortOrder ?? 0,
      active: patch.active ?? true,
      ...(patch.icon !== undefined ? { icon: patch.icon } : {}),
      ...(patch.color !== undefined ? { color: patch.color } : {}),
    }
    return Promise.resolve(row)
  },
  deleteCategory() {
    return Promise.resolve({ reassignedToId: null })
  },
  createAccount(input: NewAccount) {
    nextId += 1
    const row: Account = { ...input, id: nextId, active: input.active ?? true }
    return Promise.resolve(row)
  },
  updateAccount(
    id,
    patch,
  ) {
    const row: Account = {
      id,
      name: patch.name ?? 'Account',
      kind: patch.kind ?? 'debit',
      settlement: patch.settlement ?? 'immediate',
      active: patch.active ?? true,
    }
    return Promise.resolve(row)
  },
  deleteAccount() {
    return Promise.resolve({ reassignedToId: null })
  },
  // The real API returns the whole settings row. A patch alone would replace the loaded
  // settings with, say, one number and no milestones, and the Goals tab reads those.
  updateSettings(patch: Partial<ExpenseSettings>) {
    loadedSettings = { ...loadedSettings, ...patch }
    return Promise.resolve(loadedSettings)
  },
  // Registered in `loadedScenarios`, like a created transaction: a same-session follow-up (use the
  // copy as the plan, edit it, delete it) looked it up by id and found only the seeded scenarios,
  // so "Duplicate, then Use as my plan" failed here with "Scenario not found".
  createScenario(input: NewGoalScenario) {
    nextId += 1
    const scenario: GoalScenario = { ...input, id: nextId, isActive: false }
    loadedScenarios = [...loadedScenarios, scenario]
    return Promise.resolve(scenario)
  },
  // The plan is one scenario: activating another takes it off the rest, as the real service does.
  activateScenario(id: number) {
    const scenario = loadedScenarios.find((s) => s.id === id)
    if (!scenario) return Promise.reject(new Error('Scenario not found'))
    loadedScenarios = loadedScenarios.map((s) => ({ ...s, isActive: s.id === id }))
    return Promise.resolve({ ...scenario, isActive: true })
  },
  // The real API returns the whole row, so the patch is merged onto the stored one: a stub built
  // from the patch alone came back without the plan flag, so saving the plan's start date
  // silently un-chose it.
  updateScenario(
    id: number,
    patch: Partial<NewGoalScenario>,
  ) {
    const base = loadedScenarios.find((s) => s.id === id)
    if (!base) return Promise.reject(new Error('Scenario not found'))
    const updated: GoalScenario = { ...base, ...patch, id }
    loadedScenarios = loadedScenarios.map((s) => (s.id === id ? updated : s))
    return Promise.resolve(updated)
  },
  deleteScenario(id: number) {
    loadedScenarios = loadedScenarios.filter((s) => s.id !== id)
    return Promise.resolve()
  },
  ...docsCapturePlanWrites(
    planState,
    ({ plans, rows }) => {
      if (plans) loadedPlans = plans
      if (rows) loaded = rows
    },
    () => {
      nextId += 1
      return nextId
    },
  ),
  ...docsCaptureWealthWrites(() => {
    nextId += 1
    return nextId
  }),
}
