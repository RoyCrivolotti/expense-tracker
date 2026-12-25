import { useMemo } from 'react'
import { computeCashReconciliation, type CashRow } from '#src/engine/index.ts'
import { isStatementPaid } from '#src/engine/status.ts'
import type { Account } from '#src/types.ts'
import type { ExpenseModel } from '../expenseModel'
import { sumsOf } from '../modelSums'

/** A card with the months listed under it. */
export interface StatementCard {
  account: Account
  months: string[]
  archived: boolean
}

const chargeIn = (
  rows: CashRow[],
  accountId: number,
  yearMonth: string,
): number => rows.find((r) => r.month === yearMonth)?.cardCharges.get(accountId)?.chargeCents ?? 0

/**
 * The deferred-settlement cards with their months, newest first, and each card's charge in a month. An archived card
 * is listed only for the months whose statement is still to pay or to settle: the month-close check waits on it, and
 * this is the one place it can be marked. Once it is, the card drops out again.
 */
export function useStatementCharges(model: ExpenseModel) {
  const sums = sumsOf(model)
  const reconciliation = useMemo(
    () => computeCashReconciliation(sums.transactions, sums.accounts, sums.settings, sums.cashActuals),
    [sums],
  )

  const chargeCents = (
    accountId: number,
    yearMonth: string,
  ): number => chargeIn(reconciliation, accountId, yearMonth)

  const cards = useMemo<StatementCard[]>(() => {
    const months = [...model.months].reverse()
    const open = (
      account: Account,
      yearMonth: string,
    ) =>
      chargeIn(reconciliation, account.id, yearMonth) !== 0 &&
      !isStatementPaid(model.dataset.accountStatements, account.id, yearMonth)
    return model.dataset.accounts
      .filter((a) => a.settlement === 'deferred')
      .flatMap((account): StatementCard[] => {
        if (account.active) return [{ account, months, archived: false }]
        const left = months.filter((m) => open(account, m))
        return left.length > 0 ? [{ account, months: left, archived: true }] : []
      })
  }, [model.dataset, model.months, reconciliation])
  const deferred = useMemo(() => cards.map((c) => c.account), [cards])

  return { cards, deferred, reconciliation, chargeCents }
}
