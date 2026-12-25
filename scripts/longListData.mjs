/**
 * Two months long enough for the Transactions list to switch to drawing only the rows near the screen, with every kind of
 * row mixed in: plain spending, refunds and investments (which carry a word under the amount), some of them forecasts
 * (the word and the status then stack under the figure on a phone), withdrawals, long descriptions that wrap, and in the
 * ledger, rows with labels. A row's status is worked out from its account, so the forecasts are the card's: a card's rows
 * are forecasts until its statement for the month is paid, and neither month's is. `verify-long-list.mjs` serves them as
 * the demo CSV and as the ledger the stand-in server answers with.
 */
import { readFileSync } from 'node:fs'

/** The day the page's clock is fixed at: the app opens on October 2026. */
export const NOW = '2026-10-15T12:00:00'
/** Rows in each month: past the 300 at which the list stops drawing every row, which it loads a hundred at a time. */
export const PER_MONTH = 430
export const MONTHS = [
  { key: '2026-10', short: 'Oct', full: 'October' },
  { key: '2026-09', short: 'Sep', full: 'September' },
]

const pad = (n) => String(n).padStart(2, '0')

/** Every 17th description wraps on a phone. */
const description = (
  month,
  i,
) => (i % 17 === 0 ? `Row ${month}-${i} with a much longer description that wraps` : `Row ${month}-${i}`)

/** Both months' rows; the app sorts them. */
export function longRows() {
  const rows = []
  let id = 10_000
  for (const month of MONTHS) {
    for (let i = 0; i < PER_MONTH; i++) {
      const kind = i % 10
      const type = kind <= 1 ? 'refund' : kind <= 4 ? 'investment' : 'expense'
      rows.push({
        id: id++,
        date: `${month.key}-${pad(1 + (i % 28))}`,
        budgetMonth: month.key,
        description: description(month.key, i),
        type,
        card: [1, 3, 4, 5].includes(kind),
        // The fifth of each ten is a withdrawal: an investment that came back.
        amountCents: (kind === 4 ? -1 : 1) * (500 + ((i * 37) % 90_000)),
        labelIds: i % 9 === 0 ? [1] : i % 23 === 0 ? [2] : [],
      })
    }
  }
  return rows
}

const CSV_TYPE = { refund: 'Refund', investment: 'Investment', expense: 'Expense' }

function euros(cents) {
  const abs = Math.abs(cents)
  const whole = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return `${cents < 0 ? '-' : ''}${whole},${pad(abs % 100)} €`
}

/** The demo CSV with the long months added. The CSV has no labels, so its rows have none. */
export function longCsv(root) {
  const base = readFileSync(`${root}/fixtures/demo-expenses.csv`, 'utf8').trimEnd()
  const lines = longRows().map((row) => {
    const month = MONTHS.find((m) => m.key === row.budgetMonth)
    const day = row.date.slice(-2)
    const category = row.type === 'expense' ? 'Groceries' : ''
    const account = row.card ? 'Travel Credit' : 'Main Debit'
    return `${month.full};${day} ${month.short} 2026;${row.description};${account};${category};${CSV_TYPE[row.type]};${euros(row.amountCents)};Posted;`
  })
  return `${base}\n${lines.join('\n')}\n`
}

/** The stand-in server's ledger with the long months as its rows. */
export function longDataset(dataset) {
  return {
    ...dataset,
    accounts: [...dataset.accounts, { id: 2, name: 'Card', kind: 'credit', settlement: 'deferred', active: true }],
    labels: [
      { id: 1, name: 'Work', color: '#2563eb' },
      { id: 2, name: 'Shared', color: '#16a34a' },
    ],
    transactions: longRows().map(({ card, ...row }) => ({
      ...row,
      accountId: card ? 2 : 1,
      categoryId: 1,
      status: card ? 'forecast' : 'posted',
      cancelled: false,
    })),
  }
}
