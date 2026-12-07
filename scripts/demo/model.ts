/** The demo ledger's shapes and fixed ids, shared by the files that build it. */

export type Cell = string | number | null
export type Row = Record<string, Cell>

/** Tables the seed writes, in an order that satisfies D1's foreign keys when inserted top to bottom. */
export interface DemoLedger {
  tables: Array<{ table: string; rows: Row[] }>
}

export const ACCOUNT = { debit: 1, travelCard: 2, everydayCard: 3 } as const

/** 1 to 7 are the fixture's categories, in its order; "Other" is the one the fixture gives income. */
export const CATEGORY = {
  groceries: 1,
  dining: 2,
  transport: 3,
  utilities: 4,
  entertainment: 5,
  health: 6,
  other: 7,
  housing: 8,
  shopping: 9,
  travel: 10,
  income: 11,
  investments: 12,
} as const

export const LABEL = { trip: 1, homeOffice: 2, gifts: 3 } as const
export const FLAG = { workTravel: 1, taxDeductible: 2 } as const

/** One transaction before it has an id. */
export interface Txn {
  date: string
  description: string
  account: number
  category: number
  type: 'expense' | 'income' | 'investment' | 'refund'
  cents: number
  cancelled?: boolean
  notes?: string
  planId?: number
  installmentIndex?: number
  flagId?: number
  settledBy?: number
  reportCount?: number
  reportCoveredCents?: number
  labels?: number[]
  budgetMonth?: string
}
