// @vitest-environment node
/**
 * The statement totals the card-bill rules compare a payment with must be the figure the dashboard shows for the same
 * card and month: `computeCashReconciliation` over the dataset `loadDataset` returns. The rules read them from
 * `ledger_cells`, so this holds the two to each other, never to arithmetic of the test's own, after seeded random walks
 * over every write path (instalment plans, refunds, cancelled rows, flags, settled and report-counted rows, bulk edits
 * and purges) and after named cases, with statements marked paid and due along the way.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { computeCashReconciliation } from '#src/domain/engine/cashReconciliation.ts'
import { loadDataset } from '#functions/_shared/db.ts'
import { readCardStatements } from '#functions/_shared/adapters/d1CaptureCardBills.ts'
import { OWNER, OTHER } from '#functions/_shared/testing/expenseWorld.ts'
import {
  MONTHS,
  OWNERS,
  call,
  chance,
  idsOf,
  newAccount,
  pick,
  rows,
  type Kit,
} from '#functions/_shared/testing/rollupKit.ts'
import { newKit } from '#functions/_shared/testing/rollupWorld.ts'
import { make } from '#functions/_shared/testing/rollupScenarioKit.ts'
import { newPlan } from '#functions/_shared/testing/rollupLinkedSteps.ts'
import { seedRows, walk } from '#functions/_shared/testing/rollupWalk.ts'
import { onRequestPut as putStatement } from '../expenses/statements/index'
import { onRequestPatch as patchBulk } from '../expenses/transactions/bulk'

afterEach(() => {
  vi.useRealTimers()
})

async function kitFor(seed: number): Promise<Kit> {
  const sqlite = migratedDatabase()
  return newKit(sqlite, sqliteD1(sqlite, newStats()), seed)
}

const cards = (
  k: Kit,
  owner: string,
) => idsOf(k, 'accounts', owner, "settlement = 'deferred' AND active = 1")

async function markStatement(
  k: Kit,
  owner: string,
  accountId: number,
  yearMonth: string,
  paid: boolean,
): Promise<void> {
  const body = { accountId, yearMonth, paid, ...(paid ? { paidOn: `${yearMonth}-14` } : {}) }
  expect((await call(k, owner, putStatement, '/statements', { method: 'PUT', body })).status).toBe(200)
}

/** Marks some of each card's months paid and some due again, a month with nothing logged among them. */
async function markSomeStatements(k: Kit): Promise<void> {
  for (const owner of OWNERS) {
    for (const card of cards(k, owner)) {
      for (const month of [...MONTHS, '2027-01']) {
        if (chance(k, 0.4)) await markStatement(k, owner, card, month, true)
        if (chance(k, 0.15)) await markStatement(k, owner, card, month, false)
      }
    }
  }
}

/** Every difference between the rules' statements and the dashboard's, per active card and month, for one owner. */
async function differences(
  k: Kit,
  owner: string,
): Promise<string[]> {
  const dataset = await loadDataset(k.world.env, owner)
  const dashboard = computeCashReconciliation(
    dataset.transactions,
    dataset.accounts,
    dataset.settings,
    dataset.cashActuals,
  )
  const active = new Set(cards(k, owner))
  const ours = (await readCardStatements(k.world.env.DB, owner)).filter((s) => s.totalCents !== 0 || !s.paid)
  const theirs = dashboard.flatMap((row) =>
    [...row.cardCharges.entries()]
      .filter(([id]) => active.has(id))
      .map(([accountId, c]) => ({ accountId, yearMonth: row.month, totalCents: c.chargeCents, paid: c.paid })),
  )
  const key = (s: { accountId: number; yearMonth: string }) => `${s.accountId} ${s.yearMonth}`
  const theirsByKey = new Map(theirs.map((s) => [key(s), s]))
  const problems: string[] = []
  for (const s of ours) {
    const t = theirsByKey.get(key(s))
    // A month the dashboard has no charge for has none logged: a zero total and nothing else is the same answer.
    const want = t ?? { totalCents: 0, paid: s.paid }
    if (want.totalCents !== s.totalCents || want.paid !== s.paid) {
      problems.push(`${owner} ${key(s)}: rules ${s.totalCents} paid ${s.paid}, dashboard ${JSON.stringify(t ?? null)}`)
    }
    theirsByKey.delete(key(s))
  }
  for (const t of theirsByKey.values()) {
    if (t.totalCents !== 0 || !t.paid)
      problems.push(`${owner} ${key(t)}: missing from the rules, dashboard ${t.totalCents}`)
  }
  return problems
}

async function expectSameAsDashboard(k: Kit): Promise<void> {
  const problems = [...(await differences(k, OWNER)), ...(await differences(k, OTHER))]
  expect(problems, k.history.slice(-6).join('\n')).toEqual([])
}

describe('statement totals equal the dashboard’s', () => {
  it.each([1, 2, 3, 4, 5, 6])(
    'after a random walk, seed %i',
    async (seed) => {
      const k = await kitFor(seed)
      // A second card for each owner, so a total is never another card's.
      for (const owner of OWNERS) await newAccount(k, owner, 'credit')
      await seedRows(k, 20)
      await walk(k, 160, false)
      await markSomeStatements(k)
      await expectSameAsDashboard(k)
      await walk(k, 60, false)
      await expectSameAsDashboard(k)
    },
    120_000,
  )

  it('for the cases that change a card’s figure, each made on purpose', async () => {
    const k = await kitFor(40)
    const card = cards(k, OWNER)[0]!
    const category = idsOf(k, 'categories', OWNER)[0]
    const on = { accountId: card, categoryId: category }
    await make(k, OWNER, { ...on, amountCents: 12_345, budgetMonth: '2026-09' })
    await make(k, OWNER, { ...on, type: 'refund', amountCents: 2_000, budgetMonth: '2026-09' })
    await make(k, OWNER, { ...on, amountCents: 99_999, budgetMonth: '2026-09', cancelled: true })
    await make(k, OWNER, { ...on, type: 'income', amountCents: 5_000, budgetMonth: '2026-09' })
    await make(k, OWNER, { ...on, type: 'investment', amountCents: 7_000, budgetMonth: '2026-09' })
    const flagged = await make(k, OWNER, { ...on, amountCents: 310, budgetMonth: '2026-08' })
    const flag = idsOf(k, 'flags', OWNER)[0]
    expect(
      (
        await call(k, OWNER, patchBulk, '/transactions/bulk', {
          method: 'PATCH',
          body: { ids: [flagged], patch: { flagId: flag } },
        })
      ).status,
    ).toBe(200)
    // A refund settled by a row, which pins both, in a month where the two cancel out.
    const paidBack = await make(k, OWNER, { ...on, amountCents: 4_500, budgetMonth: '2026-07' })
    const refund = await make(k, OWNER, { ...on, type: 'refund', amountCents: 4_500, budgetMonth: '2026-07' })
    expect(
      (
        await call(k, OWNER, patchBulk, '/transactions/bulk', {
          method: 'PATCH',
          body: { ids: [refund], patch: { settledBy: paidBack } },
        })
      ).status,
    ).toBe(200)
    // An instalment plan over a year of months on the card.
    k.history.push(await newPlan(k, OWNER))
    // A statement paid with nothing logged on it, and one marked due again.
    await markStatement(k, OWNER, card, '2026-04', true)
    await markStatement(k, OWNER, card, '2026-09', true)
    await markStatement(k, OWNER, card, '2026-09', false)

    await expectSameAsDashboard(k)
    const ours = await readCardStatements(k.world.env.DB, OWNER)
    expect(ours.find((s) => s.yearMonth === '2026-09' && s.accountId === card)).toMatchObject({ paid: false })
    expect(ours.find((s) => s.yearMonth === '2026-04' && s.accountId === card)).toMatchObject({
      totalCents: 0,
      paid: true,
    })
  })

  it('leaves out a card no longer in use and the current accounts', async () => {
    const k = await kitFor(41)
    const debit = idsOf(k, 'accounts', OWNER, "settlement = 'immediate'")[0]
    await make(k, OWNER, { accountId: debit, amountCents: 1_000 })
    k.sqlite.prepare("UPDATE accounts SET active = 0 WHERE owner = ? AND settlement = 'deferred'").run(OWNER)
    await make(k, OWNER, { accountId: idsOf(k, 'accounts', OWNER, "settlement = 'deferred'")[0], amountCents: 1_000 })
    expect(await readCardStatements(k.world.env.DB, OWNER)).toEqual([])
  })

  it('does not read another person’s cards', async () => {
    const k = await kitFor(42)
    const [card] = cards(k, OTHER)
    await make(k, OTHER, { accountId: card, categoryId: pick(k, idsOf(k, 'categories', OTHER)), amountCents: 2_500 })
    await markStatement(k, OTHER, card!, '2026-09', true)
    expect(rows(k, 'SELECT COUNT(*) AS n FROM account_statements WHERE owner = ?', OTHER)[0]).toEqual({ n: 1 })
    expect(await readCardStatements(k.world.env.DB, OWNER)).toEqual([])
  })
})
