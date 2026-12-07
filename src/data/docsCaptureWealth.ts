import type { WealthAccount, WealthCheckin } from '../types'
import type { LedgerSource, NewWealthAccount, NewWealthCheckin } from './dataSource'
import { shiftBudgetMonth } from '../engine'
import { todayIso } from '../ui/components/transactionFormState'

/**
 * Two accounts and three check-ins for README / docs screenshots (DOCS_CAPTURE only), so
 * Progress has a status, a net worth line and a history to show. Dated relative to today
 * and after the seeded plan's start, which is six months back.
 */
export function docsCaptureWealthAccounts(): WealthAccount[] {
  return [
    { id: 1, name: 'Broker', kind: 'investment', sortOrder: 0, archived: false },
    { id: 2, name: 'Savings', kind: 'cash', sortOrder: 1, archived: false },
  ]
}

export function docsCaptureWealthCheckins(): WealthCheckin[] {
  const today = todayIso()
  const month = today.slice(0, 7)
  const rows: [string, number, number][] = [
    [`${shiftBudgetMonth(month, -5)}-15`, 1_004_000_00, 24_000_00],
    [`${shiftBudgetMonth(month, -3)}-15`, 1_019_500_00, 19_000_00],
    [today, 1_036_000_00, 26_000_00],
  ]
  return rows.map(([checkinDate, broker, savings], index) => ({
    id: index + 1,
    checkinDate,
    createdAt: `${checkinDate}T09:00:00.000Z`,
    entries: [
      { accountId: 1, valueCents: broker },
      { accountId: 2, valueCents: savings },
    ],
  }))
}

type WealthWrites = Pick<
  LedgerSource,
  | 'createWealthAccount'
  | 'updateWealthAccount'
  | 'deleteWealthAccount'
  | 'createWealthCheckin'
  | 'updateWealthCheckin'
  | 'deleteWealthCheckin'
>

/** The capture source's wealth writes. Nothing is stored: Progress reads the seeded check-ins above. */
export function docsCaptureWealthWrites(mintId: () => number): WealthWrites {
  return {
    createWealthAccount(input: NewWealthAccount) {
      const account: WealthAccount = { ...input, id: mintId() }
      return Promise.resolve(account)
    },
    updateWealthAccount(
      id: number,
      patch: Partial<NewWealthAccount>,
    ) {
      const account: WealthAccount = {
        id,
        name: patch.name ?? 'Account',
        kind: patch.kind ?? 'investment',
        sortOrder: patch.sortOrder ?? 0,
        archived: patch.archived ?? false,
      }
      return Promise.resolve(account)
    },
    // Like the API, an account the seeded check-ins refer to is archived and any other is removed.
    deleteWealthAccount(id: number) {
      return Promise.resolve({
        archived: docsCaptureWealthCheckins().some((c) => c.entries.some((e) => e.accountId === id)),
      })
    },
    createWealthCheckin(input: NewWealthCheckin) {
      const checkin: WealthCheckin = {
        id: mintId(),
        checkinDate: input.checkinDate,
        ...(input.note ? { note: input.note } : {}),
        createdAt: new Date().toISOString(),
        entries: input.entries.map((e) => ({ ...e })),
      }
      return Promise.resolve(checkin)
    },
    updateWealthCheckin(
      id: number,
      patch: Partial<NewWealthCheckin>,
    ) {
      const checkin: WealthCheckin = {
        id,
        checkinDate: patch.checkinDate ?? new Date().toISOString().slice(0, 10),
        createdAt: new Date().toISOString(),
        entries: (patch.entries ?? []).map((e) => ({ ...e })),
      }
      return Promise.resolve(checkin)
    },
    deleteWealthCheckin() {
      return Promise.resolve()
    },
  }
}
