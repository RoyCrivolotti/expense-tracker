import { describe, expect, it } from 'vitest'
import { byApiOrder } from '../domain/ledger'
import { docsCaptureDataSource, loadDocsCaptureDataset } from './docsCaptureDataSource'
import { loadLedger } from './ledgerLoader'

describe('docsCaptureDataSource.updateSettings', () => {
  it('returns the whole settings with the patch merged on, as the API does', async () => {
    const dataset = await loadDocsCaptureDataset()

    const updated = await docsCaptureDataSource.updateSettings!({ cashReserveMonths: 6 })

    // A patch alone would leave the Goals tab reading milestones off undefined.
    expect(updated.cashReserveMonths).toBe(6)
    expect(updated.milestones).toEqual(dataset.settings.milestones)
    expect(updated.claimantName).toBe(dataset.settings.claimantName)
  })

  it('keeps a choice of levers beside the rest of the settings', async () => {
    const dataset = await loadDocsCaptureDataset()

    const updated = await docsCaptureDataSource.updateSettings!({ goalLevers: ['rentMonthlyCents'] })

    expect(updated.goalLevers).toEqual(['rentMonthlyCents'])
    expect(updated.cashReserveMonths).toBe(dataset.settings.cashReserveMonths)
  })
})

describe('docsCaptureDataSource tips', () => {
  it('starts as an established account, so the gallery pictures carry no tip, and keeps a list written to it', async () => {
    const dataset = await loadDocsCaptureDataset()
    expect(dataset.settings).not.toHaveProperty('tipsSeen')

    const updated = await docsCaptureDataSource.updateSettings!({ tipsSeen: [] })

    expect(updated.tipsSeen).toEqual([])
    expect(updated.cashReserveMonths).toBe(dataset.settings.cashReserveMonths)
  })
})

describe('docsCaptureDataSource.updateTransaction', () => {
  it('keeps the edited row’s id and merges the patch onto it, unlike a fresh stub', async () => {
    const dataset = await loadDocsCaptureDataset()
    const before = dataset.transactions[0]!

    const updated = await docsCaptureDataSource.updateTransaction!(before.id, {
      description: 'Renamed for the test',
    })

    // The bug: stubTxn always mints a new id, so the row the UI replaces (matched by
    // id) is never the one that was actually edited — the edit silently no-ops.
    expect(updated.id).toBe(before.id)
    expect(updated.description).toBe('Renamed for the test')
    // Every field the patch did not mention survives, same guarantee updateTransactions
    // already has.
    expect(updated.amountCents).toBe(before.amountCents)
    expect(updated.categoryId).toBe(before.categoryId)
    expect(updated.accountId).toBe(before.accountId)
    expect(updated.budgetMonth).toBe(before.budgetMonth)
    expect(updated.type).toBe(before.type)
  })

  it('persists the merge, so a later read of the same row sees it', async () => {
    const dataset = await loadDocsCaptureDataset()
    const target = dataset.transactions[1]!

    await docsCaptureDataSource.updateTransaction!(target.id, { description: 'First edit' })
    const second = await docsCaptureDataSource.updateTransaction!(target.id, { amountCents: 4_242 })

    // The second patch was built on the row updateTransactions already merged onto
    // `loaded`, not on a fresh stub — proves the mutation actually landed, not just
    // the one return value.
    expect(second.id).toBe(target.id)
    expect(second.description).toBe('First edit')
    expect(second.amountCents).toBe(4_242)
  })
})

describe('docsCaptureDataSource.updateTransactions', () => {
  it('renames the chosen rows and leaves everything else on them alone', async () => {
    const dataset = await loadDocsCaptureDataset()
    const [a, b] = dataset.transactions

    const { updated, transactions } = await docsCaptureDataSource.updateTransactions!([a!.id, b!.id], {
      description: 'One common name',
    })

    expect(updated).toBe(2)
    expect(transactions.map((t) => t.id)).toEqual([a!.id, b!.id])
    expect(transactions.every((t) => t.description === 'One common name')).toBe(true)
    // Merged onto the stored row, not rebuilt from the patch: amounts survive.
    expect(transactions[0]!.amountCents).toBe(a!.amountCents)
    expect(transactions[1]!.categoryId).toBe(b!.categoryId)
  })
})

describe('docsCaptureDataSource.updateFlag', () => {
  it('merges a partial patch onto the existing flag, unlike a fresh stub', async () => {
    const dataset = await loadDocsCaptureDataset()
    const before = dataset.flags.find((f) => f.name === 'Work travel')!

    // The auto-label editor's actual save: a patch with nothing but this one field.
    const updated = await docsCaptureDataSource.updateFlag!(before.id, { autoLabelId: 1 })

    // The bug: a stub built from the patch alone came back named "Flag", losing
    // everything the editor's own patch never mentioned.
    expect(updated.id).toBe(before.id)
    expect(updated.name).toBe('Work travel')
    expect(updated.color).toBe(before.color)
    expect(updated.reimbursable).toBe(before.reimbursable)
    expect(updated.autoLabelId).toBe(1)
  })

  it('persists the merge, so a later read of the same flag sees it', async () => {
    const dataset = await loadDocsCaptureDataset()
    const target = dataset.flags.find((f) => f.name === 'Tax deductible')!

    await docsCaptureDataSource.updateFlag!(target.id, { autoLabelId: 2 })
    const second = await docsCaptureDataSource.updateFlag!(target.id, { description: 'Reviewed yearly' })

    expect(second.id).toBe(target.id)
    expect(second.autoLabelId).toBe(2)
    expect(second.description).toBe('Reviewed yearly')
  })

  it('clears autoLabelId on an explicit null, same contract as the real API', async () => {
    const dataset = await loadDocsCaptureDataset()
    const target = dataset.flags.find((f) => f.name === 'Work travel')!

    await docsCaptureDataSource.updateFlag!(target.id, { autoLabelId: 3 })
    const cleared = await docsCaptureDataSource.updateFlag!(target.id, { autoLabelId: null })

    expect(cleared.autoLabelId).toBeUndefined()
    expect(cleared.name).toBe('Work travel')
  })

  it('retroactively labels every transaction already carrying the flag', async () => {
    const dataset = await loadDocsCaptureDataset()
    const target = dataset.flags.find((f) => f.name === 'Work travel')!
    const flagged = dataset.transactions.filter((t) => t.flagId === target.id)
    const untouchedRow = dataset.transactions.find((t) => t.flagId !== target.id)!
    expect(flagged.length).toBeGreaterThan(0)

    await docsCaptureDataSource.updateFlag!(target.id, { autoLabelId: 1 })

    // The bug: the real backend's applyLabelToFlaggedTransactions has no mirror
    // here, so configuring an auto-label did nothing to rows already flagged.
    // An empty-patch updateTransaction is a no-op read of the persisted row,
    // same probe the "persists the merge" tests above use.
    for (const row of flagged) {
      const after = await docsCaptureDataSource.updateTransaction!(row.id, {})
      expect(after.labelIds).toContain(1)
    }
    // A row that never carried the flag is untouched by the retroactive apply.
    const untouchedAfter = await docsCaptureDataSource.updateTransaction!(untouchedRow.id, {})
    expect(untouchedAfter.labelIds ?? []).not.toContain(1)
  })

  it('does not duplicate the label when the same auto-label is configured twice', async () => {
    const dataset = await loadDocsCaptureDataset()
    const target = dataset.flags.find((f) => f.name === 'Work travel')!
    const flaggedRow = dataset.transactions.find((t) => t.flagId === target.id)!

    await docsCaptureDataSource.updateFlag!(target.id, { autoLabelId: 1 })
    await docsCaptureDataSource.updateFlag!(target.id, { autoLabelId: 1 })
    const updated = await docsCaptureDataSource.updateTransaction!(flaggedRow.id, {})

    expect(updated.labelIds?.filter((id) => id === 1)).toEqual([1])
  })

  it('does not fan out a label when the flag has no auto-label configured', async () => {
    const dataset = await loadDocsCaptureDataset()
    const target = dataset.flags.find((f) => f.name === 'Tax deductible')!
    const flaggedRow = dataset.transactions.find((t) => t.flagId === target.id)

    await docsCaptureDataSource.updateFlag!(target.id, { description: 'Reviewed yearly' })

    if (flaggedRow) {
      const updated = await docsCaptureDataSource.updateTransaction!(flaggedRow.id, {})
      expect(updated.labelIds ?? []).toEqual(flaggedRow.labelIds ?? [])
    }
  })
})

describe('docsCaptureDataSource auto-label forward apply', () => {
  it('labels a newly created transaction whose flag has an auto-label', async () => {
    const dataset = await loadDocsCaptureDataset()
    const target = dataset.flags.find((f) => f.name === 'Work travel')!
    await docsCaptureDataSource.updateFlag!(target.id, { autoLabelId: 1 })

    const created = await docsCaptureDataSource.createTransaction!({
      date: '2026-09-30',
      budgetMonth: '2026-09',
      description: 'Client dinner',
      accountId: 1,
      categoryId: 1,
      type: 'expense',
      amountCents: 3_200,
      cancelled: false,
      flagId: target.id,
    })

    expect(created.labelIds).toContain(1)
  })

  it('labels a transaction when its flagId is updated to a flag with an auto-label', async () => {
    const dataset = await loadDocsCaptureDataset()
    const target = dataset.flags.find((f) => f.name === 'Work travel')!
    await docsCaptureDataSource.updateFlag!(target.id, { autoLabelId: 1 })
    const unflaggedRow = dataset.transactions.find((t) => t.flagId == null)!

    const updated = await docsCaptureDataSource.updateTransaction!(unflaggedRow.id, {
      flagId: target.id,
    })

    expect(updated.labelIds).toContain(1)
  })

  it('does not duplicate a label the transaction already carries independently', async () => {
    const dataset = await loadDocsCaptureDataset()
    const target = dataset.flags.find((f) => f.name === 'Work travel')!
    await docsCaptureDataSource.updateFlag!(target.id, { autoLabelId: 1 })
    const unflaggedRow = dataset.transactions.find((t) => t.flagId == null)!
    await docsCaptureDataSource.setTransactionLabels!(unflaggedRow.id, [1])

    const updated = await docsCaptureDataSource.updateTransaction!(unflaggedRow.id, {
      flagId: target.id,
    })

    expect(updated.labelIds?.filter((id) => id === 1)).toEqual([1])
  })

  it('does not label a transaction whose flag has no auto-label', async () => {
    const dataset = await loadDocsCaptureDataset()
    const target = dataset.flags.find((f) => f.name === 'Tax deductible')!
    const unflaggedRow = dataset.transactions.find((t) => t.flagId == null)!

    const updated = await docsCaptureDataSource.updateTransaction!(unflaggedRow.id, {
      flagId: target.id,
    })

    expect(updated.labelIds ?? []).toEqual(unflaggedRow.labelIds ?? [])
  })
})

describe('docsCaptureDataSource.createLabel', () => {
  it('registers the new label so a same-session updateLabel finds it', async () => {
    await loadDocsCaptureDataset()

    const created = await docsCaptureDataSource.createLabel!({
      name: 'Madrid trip',
      color: '#10b981',
      sortOrder: 0,
      active: true,
    })
    const updated = await docsCaptureDataSource.updateLabel!(created.id, { name: 'Madrid trip, May' })

    // The bug: an unregistered createLabel left updateLabel with nothing to merge
    // onto, so it fell back to a stub that lost sortOrder and color.
    expect(updated.name).toBe('Madrid trip, May')
    expect(updated.color).toBe('#10b981')
    expect(updated.sortOrder).toBe(0)
  })
})

describe('docsCaptureDataSource.updateLabel', () => {
  it('merges a partial patch onto the existing label, unlike a fresh stub', async () => {
    await loadDocsCaptureDataset()
    const label = await docsCaptureDataSource.createLabel!({
      name: 'Work trip',
      color: '#6366f1',
      sortOrder: 3,
      active: true,
    })

    // A rename sends only the one field, same as the real editor.
    const updated = await docsCaptureDataSource.updateLabel!(label.id, { name: 'Work trip, renamed' })

    expect(updated.id).toBe(label.id)
    expect(updated.name).toBe('Work trip, renamed')
    // The bug: a stub built from the patch alone silently reset this to 0.
    expect(updated.sortOrder).toBe(3)
    expect(updated.color).toBe('#6366f1')
  })

  it('persists the merge, so a later read of the same label sees it', async () => {
    await loadDocsCaptureDataset()
    const label = await docsCaptureDataSource.createLabel!({
      name: 'Friend trip',
      color: '#f59e0b',
      sortOrder: 1,
      active: true,
    })

    await docsCaptureDataSource.updateLabel!(label.id, { description: 'Group travel' })
    const second = await docsCaptureDataSource.updateLabel!(label.id, { sortOrder: 2 })

    expect(second.description).toBe('Group travel')
    expect(second.sortOrder).toBe(2)
  })
})

describe('docsCaptureDataSource.createTransaction', () => {
  it('registers the new row so a same-session lookup by id finds it', async () => {
    await loadDocsCaptureDataset()

    const created = await docsCaptureDataSource.createTransaction!({
      date: '2026-09-30',
      budgetMonth: '2026-09',
      description: 'Kyoto ryokan',
      accountId: 1,
      categoryId: 1,
      type: 'expense',
      amountCents: 4_500,
      cancelled: false,
    })
    // Exactly the sequence TransactionForm's submit runs: create, then set the
    // label set against the id the create just returned, in the same session.
    const labelled = await docsCaptureDataSource.setTransactionLabels!(created.id, [1])

    expect(labelled.id).toBe(created.id)
    expect(labelled.labelIds).toEqual([1])
  })
})

describe('docsCaptureDataSource.setTransactionLabels', () => {
  it('merges labelIds onto the existing row, keeping everything else intact', async () => {
    const dataset = await loadDocsCaptureDataset()
    const before = dataset.transactions[0]!

    const updated = await docsCaptureDataSource.setTransactionLabels!(before.id, [1, 2])

    expect(updated.id).toBe(before.id)
    expect(updated.labelIds).toEqual([1, 2])
    expect(updated.amountCents).toBe(before.amountCents)
    expect(updated.description).toBe(before.description)
  })

  it('persists the merge, so a later read of the same row sees it', async () => {
    const dataset = await loadDocsCaptureDataset()
    const target = dataset.transactions[1]!

    await docsCaptureDataSource.setTransactionLabels!(target.id, [3])
    const second = await docsCaptureDataSource.setTransactionLabels!(target.id, [3, 4])

    expect(second.labelIds).toEqual([3, 4])
    expect(second.description).toBe(target.description)
  })

  it('rejects rather than fabricating a row for an id nothing loaded', async () => {
    await loadDocsCaptureDataset()

    await expect(docsCaptureDataSource.setTransactionLabels!(999_999, [1])).rejects.toThrow('Transaction not found')
  })
})

describe('docsCaptureDataSource scenarios', () => {
  /** What a scenario is made from: a seeded one without its id and plan flag. */
  async function seedInput() {
    const dataset = await loadDocsCaptureDataset()
    const { id, isActive, ...input } = dataset.goalScenarios[0]!
    void id
    void isActive
    return { dataset, input }
  }

  it('registers a created scenario, so a same-session "use as plan" finds it', async () => {
    const { input } = await seedInput()

    const made = await docsCaptureDataSource.createScenario!({ ...input, name: 'A copy' })
    const active = await docsCaptureDataSource.activateScenario!(made.id)

    // Before: "Scenario not found", because only the seeded rows were looked in.
    expect(active).toMatchObject({ id: made.id, name: 'A copy', isActive: true })
  })

  it('takes the plan flag off the scenario that had it when another is activated', async () => {
    const { dataset } = await seedInput()
    const plan = dataset.goalScenarios.find((s) => s.isActive)!
    const other = dataset.goalScenarios.find((s) => !s.isActive)!

    await docsCaptureDataSource.activateScenario!(other.id)
    const oldPlan = await docsCaptureDataSource.updateScenario!(plan.id, { name: 'Renamed' })

    expect(oldPlan.isActive).toBe(false)
    expect(oldPlan.name).toBe('Renamed')
  })

  it('merges an update onto a created scenario, keeping what the patch did not mention', async () => {
    const { input } = await seedInput()
    const made = await docsCaptureDataSource.createScenario!({ ...input, name: 'A copy', horizonYears: 25 })

    const updated = await docsCaptureDataSource.updateScenario!(made.id, { name: 'Renamed' })

    expect(updated).toMatchObject({ id: made.id, name: 'Renamed', horizonYears: 25 })
  })

  it('persists an update, so a later one starts from it', async () => {
    const { input } = await seedInput()
    const made = await docsCaptureDataSource.createScenario!({ ...input, name: 'A copy' })

    await docsCaptureDataSource.updateScenario!(made.id, { horizonYears: 12 })
    const second = await docsCaptureDataSource.updateScenario!(made.id, { name: 'Renamed' })

    expect(second).toMatchObject({ name: 'Renamed', horizonYears: 12 })
  })

  it('rejects rather than fabricating a scenario for an id nothing loaded', async () => {
    await loadDocsCaptureDataset()

    await expect(docsCaptureDataSource.updateScenario!(999_999, { name: 'x' })).rejects.toThrow('Scenario not found')
    await expect(docsCaptureDataSource.activateScenario!(999_999)).rejects.toThrow('Scenario not found')
  })

  it('forgets a deleted scenario', async () => {
    const { input } = await seedInput()
    const made = await docsCaptureDataSource.createScenario!({ ...input, name: 'A copy' })

    await docsCaptureDataSource.deleteScenario!(made.id)

    await expect(docsCaptureDataSource.activateScenario!(made.id)).rejects.toThrow('Scenario not found')
  })

  it('starts from the seeded scenarios again on a new load', async () => {
    const { input } = await seedInput()
    const made = await docsCaptureDataSource.createScenario!({ ...input, name: 'A copy' })

    await loadDocsCaptureDataset()

    await expect(docsCaptureDataSource.activateScenario!(made.id)).rejects.toThrow('Scenario not found')
  })
})

describe('docsCaptureDataSource ledger parts', () => {
  const source = docsCaptureDataSource as Required<typeof docsCaptureDataSource>

  it('serves the dataset it loads in parts, with the demo flags and plans among the pinned rows', async () => {
    const dataset = await loadDocsCaptureDataset()
    const reference = await source.readReferencePart()
    expect(reference.rowCount).toBe(dataset.transactions.length)
    expect(reference.reference.flags).toEqual(dataset.flags)
    expect(reference.pinned.some((t) => t.flagId != null)).toBe(true)
    expect(reference.pinned.some((t) => t.planId != null)).toBe(true)
  })

  it('moves the revision when a row is added and when a flag is, and not when nothing changed', async () => {
    await loadDocsCaptureDataset()
    const start = await source.readReferencePart()
    const first = start.revision
    expect((await source.readReferencePart()).revision).toBe(first)

    const created = await docsCaptureDataSource.createTransaction!({
      date: '2026-05-02',
      budgetMonth: '2026-05',
      description: 'Revision test',
      accountId: 1,
      categoryId: 1,
      type: 'expense',
      amountCents: 100,
      cancelled: false,
    })
    const afterRow = await source.readReferencePart()
    expect(afterRow.revision).not.toBe(first)
    expect(afterRow.rowCount).toBe(start.rowCount + 1)
    expect(created.id).toBeGreaterThan(0)

    await loadDocsCaptureDataset()
    const base = (await source.readReferencePart()).revision
    await docsCaptureDataSource.createFlag!({
      name: 'Another',
      color: '#000000',
      reimbursable: false,
      sortOrder: 9,
      active: true,
    })
    const afterFlag = await source.readReferencePart()
    expect(afterFlag.revision).not.toBe(base)
    expect(afterFlag.reference.flags.map((f) => f.name)).toContain('Another')
  })

  it('shows a row edited since the load in the months part, and loads as a ledger', async () => {
    const dataset = await loadDocsCaptureDataset()
    const target = dataset.transactions[0]!
    await docsCaptureDataSource.updateTransaction!(target.id, { description: 'Edited for the parts test' })
    const rows = await source.readMonthsPart({ from: target.budgetMonth, to: target.budgetMonth })
    expect(rows.transactions.find((t) => t.id === target.id)?.description).toBe('Edited for the parts test')
    const loaded = await loadLedger(source)
    expect(loaded.ledger.hydrated.find((t) => t.id === target.id)?.description).toBe('Edited for the parts test')
  })

  it('lists what it loads in the order the API returns rows, with the demo rows among them', async () => {
    const { transactions } = await loadDocsCaptureDataset()
    expect(transactions).toEqual([...transactions].sort(byApiOrder))
    expect(transactions.some((t) => t.planId != null)).toBe(true)
  })

  it('builds the demo claim from the fixture in its own order, which sorting first would change', async () => {
    const { transactions } = await loadDocsCaptureDataset()
    const refund = transactions.find((t) => t.id === 970_500)
    const settled = transactions.find((t) => t.settledBy === 970_500)
    expect(refund?.amountCents).toBe(settled?.amountCents)
    // The cheapest flagged expense differs when the rows are dealt out newest first.
    expect(refund?.amountCents).toBe(1499)
  })
})

describe('docsCaptureDataSource.deleteWealthAccount', () => {
  it('archives a seeded account that check-ins refer to', async () => {
    await expect(docsCaptureDataSource.deleteWealthAccount!(1)).resolves.toEqual({ archived: true })
  })

  it('removes an account no check-in mentions, as the API does', async () => {
    const created = await docsCaptureDataSource.createWealthAccount!({
      name: 'Spare',
      kind: 'cash',
      sortOrder: 2,
      archived: false,
    })

    await expect(docsCaptureDataSource.deleteWealthAccount!(created.id)).resolves.toEqual({ archived: false })
  })
})

describe('docsCaptureDataSource deletes and receipts', () => {
  const source = docsCaptureDataSource as Required<typeof docsCaptureDataSource>
  const monthOf = async (budgetMonth: string) =>
    (await source.readMonthsPart({ from: budgetMonth, to: budgetMonth })).transactions

  it('removes a deleted row, so the month read back after the write no longer has it', async () => {
    const dataset = await loadDocsCaptureDataset()
    const target = dataset.transactions[0]!
    const before = await source.readReferencePart()

    await source.deleteTransaction(target.id)

    expect((await monthOf(target.budgetMonth)).some((t) => t.id === target.id)).toBe(false)
    const after = await source.readReferencePart()
    expect(after.rowCount).toBe(before.rowCount - 1)
    expect(after.revision).not.toBe(before.revision)
  })

  it('removes the rows of a bulk delete and counts only those that were there', async () => {
    const dataset = await loadDocsCaptureDataset()
    const [a, b] = dataset.transactions
    const before = await source.readReferencePart()

    const result = await source.deleteTransactions([a!.id, b!.id, 123_456_789])

    expect(result).toEqual({ deleted: 2, requested: 3 })
    expect((await source.readReferencePart()).rowCount).toBe(before.rowCount - 2)
    expect((await monthOf(a!.budgetMonth)).some((t) => t.id === a!.id)).toBe(false)
  })

  it('makes what a deleted reimbursement covered owed again, as the API does', async () => {
    const covered = (await loadDocsCaptureDataset()).transactions.find((t) => t.settledBy === 970_500)!

    await source.deleteTransaction(970_500)

    const row = (await monthOf(covered.budgetMonth)).find((t) => t.id === covered.id)
    expect(row).toBeDefined()
    expect(row).not.toHaveProperty('settledBy')
  })

  it('takes a deleted row’s receipts with it', async () => {
    const dataset = await loadDocsCaptureDataset()
    const receipt = dataset.attachments[0]!
    expect(await source.readReceiptsPart(receipt.transactionId)).toHaveLength(1)

    await source.deleteTransaction(receipt.transactionId)

    expect(await source.readReceiptsPart(receipt.transactionId)).toEqual([])
  })

  it('lists an added receipt and forgets a removed one', async () => {
    const dataset = await loadDocsCaptureDataset()
    const row = dataset.transactions[0]!

    const added = await source.uploadAttachment(row.id, new File(['x'], 'r.jpg', { type: 'image/jpeg' }))
    expect(await source.readReceiptsPart(row.id)).toEqual([added])

    await source.deleteAttachment(added.id)
    expect(await source.readReceiptsPart(row.id)).toEqual([])
  })

  it('starts from the seeded rows and receipts again on a new load', async () => {
    const dataset = await loadDocsCaptureDataset()
    await source.deleteTransaction(dataset.attachments[0]!.transactionId)

    const again = await loadDocsCaptureDataset()

    expect(again.transactions).toHaveLength(dataset.transactions.length)
    expect(await source.readReceiptsPart()).toEqual(dataset.attachments)
  })
})

describe('docsCaptureDataSource installment plans', () => {
  const source = docsCaptureDataSource as Required<typeof docsCaptureDataSource>
  const plansNow = async () => (await source.readReferencePart()).reference.installmentPlans

  it('forgets a deleted plan, so the plans read back after the write no longer have it, and keeps its payments', async () => {
    const dataset = await loadDocsCaptureDataset()
    const plan = dataset.installmentPlans[0]!
    const payments = dataset.transactions.filter((t) => t.planId === plan.id)
    expect(payments.length).toBeGreaterThan(0)
    const before = (await source.readReferencePart()).revision

    await source.deleteInstallmentPlan(plan.id)

    expect((await plansNow()).some((p) => p.id === plan.id)).toBe(false)
    expect((await source.readReferencePart()).revision).not.toBe(before)
    const month = await source.readMonthsPart({ from: payments[0]!.budgetMonth, to: payments[0]!.budgetMonth })
    const kept = month.transactions.find((t) => t.id === payments[0]!.id)
    expect(kept).toBeDefined()
    expect(kept).not.toHaveProperty('planId')
    expect(kept).not.toHaveProperty('installmentIndex')
    await expect(source.deleteInstallmentPlan(plan.id)).rejects.toThrow('not found')
  })

  it('keeps a created plan, and merges an edit onto it rather than rebuilding it from the patch', async () => {
    await loadDocsCaptureDataset()
    const created = await source.createInstallmentPlan({
      description: 'Sofa',
      totalCount: 6,
      amountCents: 12_500,
      accountId: 1,
      categoryId: 1,
      type: 'expense',
      anchorBudgetMonth: '2026-03',
      startInstallmentIndex: 1,
      active: true,
      dueDayOfMonth: 12,
    })
    expect(await plansNow()).toContainEqual(created)

    const edited = await source.updateInstallmentPlan(created.id, { active: false })

    expect(edited).toEqual({ ...created, active: false })
    expect((await plansNow()).find((p) => p.id === created.id)).toEqual(edited)
  })

  it('keeps a payment added with its plan, and the plan', async () => {
    const dataset = await loadDocsCaptureDataset()
    const { date, budgetMonth, accountId, categoryId } = dataset.transactions[0]!
    const what = { description: 'Sofa', accountId, categoryId, type: 'expense' as const }
    const plan = {
      ...what,
      totalCount: 4,
      amountCents: 500,
      anchorBudgetMonth: budgetMonth,
      startInstallmentIndex: 2,
      active: true,
    }
    const payment = { ...what, date, budgetMonth, amountCents: 501, cancelled: false }
    const saved = await source.createTransactionWithPlan({ payment, plan })
    expect(saved.transaction).toMatchObject({ amountCents: 501, planId: saved.plan!.id, installmentIndex: 2 })
    expect(await plansNow()).toContainEqual({ ...plan, id: saved.plan!.id })
    const month = await source.readMonthsPart({ from: budgetMonth, to: budgetMonth })
    expect(month.transactions.filter((t) => t.id === saved.transaction.id)).toMatchObject([saved.transaction])
  })

  it('keeps a plan made for a payment, and the payment edited and on it', async () => {
    const dataset = await loadDocsCaptureDataset()
    const row = dataset.transactions.find((t) => t.planId === undefined)!
    const { transaction, plan } = await source.addPlanToTransaction(row.id, {
      payment: { amountCents: 501 },
      plan: {
        description: row.description,
        totalCount: 4,
        amountCents: 500,
        accountId: row.accountId,
        categoryId: row.categoryId,
        type: row.type,
        anchorBudgetMonth: row.budgetMonth,
        startInstallmentIndex: 2,
        active: true,
      },
      seenPlanId: null,
    })
    expect(transaction).toEqual({ ...row, amountCents: 501, planId: plan.id, installmentIndex: 2 })
    expect(await plansNow()).toContainEqual(plan)
    const month = await source.readMonthsPart({ from: row.budgetMonth, to: row.budgetMonth })
    expect(month.transactions.filter((t) => t.id === row.id)).toMatchObject([transaction])
  })

  it('reads the due day as the API does: a day sets it, null clears it, absent leaves it', async () => {
    const dataset = await loadDocsCaptureDataset()
    const plan = dataset.installmentPlans[0]!
    const set = await source.updateInstallmentPlan(plan.id, { dueDayOfMonth: 20 })
    expect(set.dueDayOfMonth).toBe(20)
    expect((await source.updateInstallmentPlan(plan.id, { description: 'Renamed' })).dueDayOfMonth).toBe(20)
    expect(await source.updateInstallmentPlan(plan.id, { dueDayOfMonth: null })).not.toHaveProperty('dueDayOfMonth')
    await expect(source.updateInstallmentPlan(123_456_789, { active: false })).rejects.toThrow('not found')
  })
})
