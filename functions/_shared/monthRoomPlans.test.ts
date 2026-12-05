/**
 * A bulk edit that sets a month counts the rows that move into it twice: once to refuse early and once as the guard in
 * its batch. Both must read the ids it was given and nothing else, so the cost follows the edit and not the ledger:
 * one lookup by key per id, with or without table statistics, whose absence D1 does not promise.
 */
import { describe, expect, it } from 'vitest'
import { syntheticLedger } from '#src/testing/syntheticLedger.ts'
import { OTHER_OWNER, OWNER, planOf, queryDb } from '#src/testing/transactionQueryKit.ts'
import { createD1ExpenseRepository } from './adapters/d1ExpenseRepository'

async function movePlans(
  perMonth: number,
  analyze: boolean,
): Promise<string[][]> {
  const kit = queryDb(syntheticLedger({ months: 24, perMonth, seed: 4 }), [
    { owner: OTHER_OWNER, dataset: syntheticLedger({ months: 12, perMonth: 15, seed: 5 }) },
  ])
  if (analyze) kit.sqlite.exec('ANALYZE')
  const ids = (
    kit.sqlite.prepare('SELECT id FROM transactions WHERE owner = ? ORDER BY id LIMIT 3').all(OWNER) as {
      id: number
    }[]
  ).map((row) => row.id)
  kit.statements.length = 0
  await createD1ExpenseRepository({ DB: kit.d1 }).bulkUpdateTransactions(OWNER, ids, { budgetMonth: '2030-01' })
  const counts = kit.statements.filter((s) => s.sql.startsWith('WITH moving'))
  expect(counts, 'the check and the guard').toHaveLength(2)
  return counts.map((statement) => planOf(kit.sqlite, statement))
}

describe.each([false, true])('the count of rows a bulk edit moves, with table statistics: %s', (analyze) => {
  it.each([20, 400])(
    'looks up each id by key and reads none of the owner’s other rows (%i a month)',
    async (perMonth) => {
      for (const plan of await movePlans(perMonth, analyze)) {
        const text = plan.join('\n')
        expect(text).toMatch(/SCAN j VIRTUAL TABLE INDEX/)
        expect(text).toMatch(/SEARCH t USING INTEGER PRIMARY KEY \(rowid=\?\)/)
        expect(text).toMatch(/SEARCH ledger_months USING PRIMARY KEY \(owner=\? AND budget_month=\?\)/)
        expect(text, 'no walk of an owner index').not.toMatch(/SEARCH t USING (COVERING )?INDEX/)
        expect(text).not.toMatch(/SCAN t\b/)
      }
    },
  )
})
