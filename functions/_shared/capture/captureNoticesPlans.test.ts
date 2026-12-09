/**
 * What the series read behind a notification costs, and what it must never do: scan the table or read another owner's
 * rows. The first statement is bounded by the days around the waiting payments, the second by the descriptions the
 * first found, so neither grows with the ledger. The read is also held to the answer the whole-history series give.
 */
import { describe, expect, it } from 'vitest'
import { matchPushesToSeries } from '#src/domain/capture/seriesMatch.ts'
import type { ListedPayment } from '#src/domain/capture/notice.ts'
import { groupTransactions } from '#src/domain/engine/recurringDetect.ts'
import { occurrenceGroupFromSeries } from '#src/domain/engine/recurringSeries.ts'
import { syntheticLedger } from '#src/testing/syntheticLedger.ts'
import { OTHER_OWNER, OWNER, planOf, queryDb } from '#src/testing/transactionQueryKit.ts'
import { createD1ExpenseRepository } from '../adapters/d1ExpenseRepository'
import { readSeriesFor } from '../adapters/d1CaptureNotices'
import { SERIES_CANDIDATES_SQL, SERIES_OF_DESCRIPTIONS_SQL } from './captureNoticesSql'

const ledger = syntheticLedger({ months: 24, perMonth: 40, seed: 9 })

function setup() {
  return queryDb(ledger, [{ owner: OTHER_OWNER, dataset: syntheticLedger({ months: 12, perMonth: 15, seed: 8 }) }])
}

const waiting = (
  id: string,
  amountCents: number,
  day: string,
  suggestedType: ListedPayment['suggestedType'],
): ListedPayment => ({
  id,
  accountId: null,
  amountCents,
  currency: 'EUR',
  occurredAt: `${day}T12:00:00+01:00`,
  localDate: day,
  createdAt: `${day}T11:00:01.000Z`,
  merchantRaw: null,
  suggestedType,
})

const daysAfter = (
  day: string,
  days: number,
) => new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10)

/**
 * A waiting payment a month after the newest charge of each of the ledger's series, at its price, and one at each
 * price of the ledger's newest month that is no series' charge.
 */
function payments(): ListedPayment[] {
  const groups = groupTransactions([...ledger.transactions])
  const due = groups.slice(0, 40).map((g, i) => {
    const direction = g.key.type === 'income' || g.key.type === 'refund' ? 'income' : 'expense'
    return waiting(`s${i}`, Math.abs(g.amountCents), daysAfter(g.dates.at(-1)!, 30), direction)
  })
  const newest = ledger.transactions
    .map((t) => t.date)
    .sort()
    .at(-1)!
  const recent = ledger.transactions.filter((t) => t.date.slice(0, 7) === newest.slice(0, 7) && !t.cancelled)
  const prices = [...new Set(recent.map((t) => Math.abs(t.amountCents)))].slice(0, 20)
  return [...due, ...prices.map((cents, i) => waiting(`p${i}`, cents, daysAfter(newest, 20), 'expense'))]
}

describe.each([false, true])('the series read for a notification, with table statistics: %s', (analyze) => {
  it('finds the descriptions through the owner’s days and their rows through the description index, with no scan', async () => {
    const kit = setup()
    if (analyze) kit.sqlite.exec('ANALYZE')
    kit.statements.length = 0
    await readSeriesFor(kit.d1, OWNER, payments())

    expect(kit.statements.map((s) => s.sql)).toEqual([SERIES_CANDIDATES_SQL, SERIES_OF_DESCRIPTIONS_SQL])
    const [candidates, rows] = kit.statements.map((s) => planOf(kit.sqlite, s))
    expect(candidates!.join('\n')).toMatch(
      /SEARCH transactions USING INDEX idx_txn_owner_date \(owner=\? AND date>\? AND date<\?\)/,
    )
    expect(rows!.join('\n')).toMatch(
      /SEARCH transactions USING INDEX idx_txn_owner_desc_norm \(owner=\? AND description_norm=\?\)/,
    )
    for (const plan of [candidates!, rows!]) expect(plan.join('\n')).not.toMatch(/SCAN transactions/)
    for (const s of kit.statements) expect(s.params[0]).toBe(OWNER)
  })
})

describe('the series it reads', () => {
  it('give every waiting payment the hint the whole history’s series give it', async () => {
    const kit = setup()
    const page = payments()
    const pushes = page.map((p) => ({ ...p, votedDescription: null }))
    const hintsWith = (series: Awaited<ReturnType<typeof readSeriesFor>>) =>
      [...matchPushesToSeries(pushes, [], { groups: series.map(occurrenceGroupFromSeries) })].map(([id, hint]) => [
        id,
        hint.kind,
        hint.kind === 'none'
          ? null
          : hint.kind === 'choose'
            ? hint.series.map((s) => s.seriesKey).sort()
            : hint.series.seriesKey,
      ])
    const whole = hintsWith(await createD1ExpenseRepository({ DB: kit.d1 }).readSeries(OWNER))
    const narrow = hintsWith(await readSeriesFor(kit.d1, OWNER, page))
    expect(narrow).toEqual(whole)
    expect(whole.some(([, kind]) => kind !== 'none')).toBe(true)
  })
})
