import { describe, expect, it } from 'vitest'
import { EXPORT_CSV_HEADER } from './exportCsvFormat'
import { parseExportCsv } from './parseExportCsv'
import type { ExpenseDataset } from '../types'
import { defaultExpenseSettings } from '../engine'
import { validateNewTransaction } from '../application/transactionValidation'

const DATASET: ExpenseDataset = {
  flags: [],
  labels: [],
  attachments: [],
  categories: [{ id: 1, name: 'Groceries', monthlyBudgetCents: 50000, sortOrder: 0, active: true }],
  accounts: [{ id: 2, name: 'Santander Debit', kind: 'debit', settlement: 'immediate', active: true }],
  transactions: [],
  accountStatements: [],
  cashActuals: [],
  goalScenarios: [],
  installmentPlans: [],
  wealthAccounts: [],
  wealthCheckins: [],
  settings: defaultExpenseSettings(),
}

const VALID_ROW = '1,2026-06-15,2026-06,Mercadona,Groceries,Santander Debit,expense,1250,posted,0,'

describe('parseExportCsv', () => {
  it('parses a valid export row', () => {
    const { rows, errors } = parseExportCsv(`${EXPORT_CSV_HEADER}\n${VALID_ROW}`, DATASET)
    expect(errors).toHaveLength(0)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.input).toMatchObject({
      date: '2026-06-15',
      budgetMonth: '2026-06',
      description: 'Mercadona',
      categoryId: 1,
      accountId: 2,
      type: 'expense',
      amountCents: 1250,
      cancelled: false,
    })
  })

  it('rejects unknown category', () => {
    const header = 'id,date,budget_month,description,category,account,type,amount_cents,status,cancelled,notes'
    const row = '1,2026-06-15,2026-06,Test,Unknown,Santander Debit,expense,100,posted,0,'
    const { rows, errors } = parseExportCsv(`${header}\n${row}`, DATASET)
    expect(rows).toHaveLength(0)
    expect(errors[0]?.message).toContain('Unknown category')
  })

  it('refuses a negative amount on anything but an investment, naming the line', () => {
    const rows = [
      '1,2026-06-15,2026-06,Ok,Groceries,Santander Debit,expense,1250,posted,0,',
      '2,2026-06-16,2026-06,Bad,Groceries,Santander Debit,expense,-500,posted,0,',
      '3,2026-06-17,2026-06,Bad refund,Groceries,Santander Debit,refund,-500,posted,0,',
    ]
    const { rows: parsed, errors } = parseExportCsv(`${EXPORT_CSV_HEADER}\n${rows.join('\n')}`, DATASET)
    expect(parsed).toHaveLength(1)
    // Lines count the header as line 1, so these are the file's own lines.
    expect(errors).toEqual([
      { line: 3, message: 'Amounts must be positive, except a withdrawal from an investment' },
      { line: 4, message: 'Amounts must be positive, except a withdrawal from an investment' },
    ])
  })

  it('accepts a negative investment, which is a withdrawal', () => {
    const row = '1,2026-06-15,2026-06,Sold,Groceries,Santander Debit,investment,-500000,posted,0,'
    const { rows, errors } = parseExportCsv(`${EXPORT_CSV_HEADER}\n${row}`, DATASET)
    expect(errors).toHaveLength(0)
    expect(rows[0]?.input).toMatchObject({ type: 'investment', amountCents: -500_000 })
  })

  it('refuses a fraction of a cent, naming the line', () => {
    const row = '1,2026-06-15,2026-06,Odd,Groceries,Santander Debit,expense,12.5,posted,0,'
    const { rows, errors } = parseExportCsv(`${EXPORT_CSV_HEADER}\n${row}`, DATASET)
    expect(rows).toHaveLength(0)
    expect(errors).toEqual([{ line: 2, message: 'Amount must be a whole number of cents' }])
  })

  it('skips zero-amount rows', () => {
    const header = 'id,date,budget_month,description,category,account,type,amount_cents,status,cancelled,notes'
    const row = '1,2026-06-15,2026-06,,Groceries,Santander Debit,expense,0,forecast,0,'
    const { rows, errors } = parseExportCsv(`${header}\n${row}`, DATASET)
    expect(rows).toHaveLength(0)
    expect(errors[0]?.message).toContain('zero')
  })

  it('handles quoted descriptions with commas', () => {
    const header = 'id,date,budget_month,description,category,account,type,amount_cents,status,cancelled,notes'
    const row = '1,2026-06-15,2026-06,"Shop, sale",Groceries,Santander Debit,expense,500,posted,0,'
    const { rows } = parseExportCsv(`${header}\n${row}`, DATASET)
    expect(rows[0]?.input.description).toBe('Shop, sale')
  })
})

/** One export line with the date and budget month given, everything else as {@link VALID_ROW}. */
const lineDated = (
  date: string,
  budgetMonth = '2026-06',
) => `1,${date},${budgetMonth},Shop,Groceries,Santander Debit,expense,1250,posted,0,`

const parseLines = (...lines: string[]) => parseExportCsv(`${EXPORT_CSV_HEADER}\n${lines.join('\n')}`, DATASET)

describe('parseExportCsv — dates', () => {
  it('skips a line whose date is not a date, naming it, and still imports the lines around it', () => {
    const { rows, errors } = parseLines(lineDated('2026-06-14'), lineDated('not-a-date'), lineDated('2026-06-16'))

    expect(rows.map((r) => [r.line, r.input.date])).toEqual([
      [2, '2026-06-14'],
      [4, '2026-06-16'],
    ])
    expect(errors).toEqual([{ line: 3, message: 'Invalid date: not-a-date (expected YYYY-MM-DD)' }])
  })

  it('still asks for an empty date as a missing one', () => {
    const { rows, errors } = parseLines(lineDated(''))

    expect(rows).toHaveLength(0)
    expect(errors).toEqual([{ line: 2, message: 'date and budget_month are required' }])
  })

  it.each([
    ['a day past the end of its month', '2026-04-31'],
    ['February 30th', '2026-02-30'],
    ['a month 13', '2026-13-01'],
    ['a month 0', '2026-00-10'],
    ['a day 0', '2026-06-00'],
  ])('refuses %s, a date that only looks like one', (_what, date) => {
    const { rows, errors } = parseLines(lineDated(date))

    expect(rows).toHaveLength(0)
    expect(errors).toEqual([{ line: 2, message: `Invalid date: ${date} (expected YYYY-MM-DD)` }])
  })

  it.each([
    ['day first, with slashes', '15/06/2026'],
    ['month first, with slashes', '06/15/2026'],
    ['without leading zeros', '2026-6-5'],
    ['without separators', '20260615'],
    ['in words', '15 Jun 2026'],
    ['with a time', '2026-06-15T10:30:00'],
    ['with a time and a zone', '2026-06-15T10:30:00Z'],
    ['with a space after it', '2026-06-15 '],
  ])('refuses a date written %s, which the export never writes', (_how, date) => {
    const { rows, errors } = parseLines(lineDated(date))

    expect(rows).toHaveLength(0)
    expect(errors).toEqual([{ line: 2, message: `Invalid date: ${date} (expected YYYY-MM-DD)` }])
  })

  it('takes the 29th of February in a leap year, and refuses it in any other', () => {
    const { rows, errors } = parseLines(
      lineDated('2024-02-29', '2024-02'),
      lineDated('2000-02-29', '2000-02'),
      lineDated('2026-02-29', '2026-02'),
      lineDated('1900-02-29', '1900-02'),
    )

    expect(rows.map((r) => r.input.date)).toEqual(['2024-02-29', '2000-02-29'])
    expect(errors.map((e) => e.line)).toEqual([4, 5])
  })

  it('takes a day far in the past or the future, as the server and the form do', () => {
    const { rows, errors } = parseLines(
      lineDated('1900-01-01', '1900-01'),
      lineDated('0999-12-31', '0999-12'),
      lineDated('2999-12-31', '2999-12'),
      lineDated('9999-12-31', '9999-12'),
    )

    expect(errors).toEqual([])
    expect(rows.map((r) => r.input.date)).toEqual(['1900-01-01', '0999-12-31', '2999-12-31', '9999-12-31'])
  })

  it('refuses a year the server cannot read back as written', () => {
    // A year under 100 is read as 19xx by the date helpers the server shares, so it refuses one; so does the import.
    const { rows, errors } = parseLines(lineDated('0050-01-01', '0050-01'), lineDated('12026-01-01', '2026-01'))

    expect(rows).toHaveLength(0)
    expect(errors.map((e) => e.message)).toEqual([
      'Invalid date: 0050-01-01 (expected YYYY-MM-DD)',
      'Invalid date: 12026-01-01 (expected YYYY-MM-DD)',
    ])
  })

  it.each(['2026-13', '2026-00', '2026-6', '06/2026', 'June 2026', '2026-06-15', 'not-a-month'])(
    'refuses a budget month written %j',
    (budgetMonth) => {
      const { rows, errors } = parseLines(lineDated('2026-06-15', budgetMonth))

      expect(rows).toHaveLength(0)
      expect(errors).toEqual([{ line: 2, message: `Invalid budget month: ${budgetMonth} (expected YYYY-MM)` }])
    },
  )
})

/** One export line with the description and note given, everything else as {@link VALID_ROW}. */
const lineWith = (
  description: string,
  notes = '',
) => `1,2026-06-15,2026-06,${description},Groceries,Santander Debit,expense,1250,posted,0,${notes}`

describe('parseExportCsv — description and note lengths', () => {
  it('takes a description of 140 characters, and one that is 140 once its spaces are trimmed', () => {
    const { rows, errors } = parseLines(lineWith('d'.repeat(140)), lineWith(`  ${'d'.repeat(140)}  `))

    expect(errors).toEqual([])
    expect(rows).toHaveLength(2)
  })

  it('skips a description of 141 characters, naming its line, and imports the lines around it', () => {
    const { rows, errors } = parseLines(lineWith('Shop'), lineWith('d'.repeat(141)), lineWith('Shop'))

    expect(rows.map((r) => r.line)).toEqual([2, 4])
    expect(errors).toEqual([{ line: 3, message: 'Description is longer than 140 characters' }])
  })

  it('takes a note of 2,000 characters and skips one of 2,001, naming its line', () => {
    const { rows, errors } = parseLines(lineWith('Shop', 'n'.repeat(2_000)), lineWith('Shop', 'n'.repeat(2_001)))

    expect(rows.map((r) => r.input.notes?.length)).toEqual([2_000])
    expect(errors).toEqual([{ line: 3, message: 'Note is longer than 2,000 characters' }])
  })

  it('measures a guarded description as it will be stored, without the guard', () => {
    // The export writes a leading quote mark before a formula trigger; the row stores the text without it.
    const { errors } = parseLines(lineWith(`'=${'d'.repeat(139)}`))

    expect(errors).toEqual([])
  })
})

describe('parseExportCsv — the page refuses what the server refuses, and nothing else', () => {
  // Each value goes through the import and, as the row it would send, through the server's own check. Where the two
  // disagree, either a whole batch stops at the server or a good line is skipped.
  const cases: [string, string][] = [
    ['a date', lineDated('2026-06-15')],
    ['an impossible date', lineDated('2026-02-30')],
    ['a date with a time', lineDated('2026-06-15T10:00:00')],
    ['a two-digit year', lineDated('0050-01-01', '0050-01')],
    ['a leap day', lineDated('2024-02-29', '2024-02')],
    ['a far year', lineDated('9999-12-31', '9999-12')],
    ['a budget month 13', lineDated('2026-06-15', '2026-13')],
    ['a budget month with a day', lineDated('2026-06-15', '2026-06-15')],
    ['a description of 140', lineWith('d'.repeat(140))],
    ['a description of 141', lineWith('d'.repeat(141))],
    ['a description of 140 with spaces round it', lineWith(` ${'d'.repeat(140)} `)],
    ['a note of 2,000', lineWith('Shop', 'n'.repeat(2_000))],
    ['a note of 2,001', lineWith('Shop', 'n'.repeat(2_001))],
    ['a note of 2,000 letters and a space after them', lineWith('Shop', `"${'n'.repeat(2_000)} "`)],
  ]

  it.each(cases)('agrees on %s', (_what, line) => {
    const fields = line.split(',')
    const sent = {
      date: fields[1]!,
      budgetMonth: fields[2]!,
      description: fields[3]!,
      categoryId: 1,
      accountId: 2,
      type: 'expense' as const,
      amountCents: 1250,
      cancelled: false,
      ...(fields[10] ? { notes: fields[10].replace(/^"|"$/g, '') } : {}),
    }
    const serverRefuses = (() => {
      try {
        validateNewTransaction(sent)
        return false
      } catch {
        return true
      }
    })()

    expect(parseLines(line).errors.length > 0).toBe(serverRefuses)
  })
})
