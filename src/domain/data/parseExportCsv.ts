/**
 * Parse transaction CSV exported by exportTransactionsCsv (comma-separated,
 * quoted fields, which may hold line breaks). Resolves category and account names against the live dataset.
 */
import { unguardCsvValue } from './csvFormulaGuard'
import type { ExpenseDataset, TxnType } from '../types'
import type { NewTransaction } from './dataSource'
import { parseIsoDate } from '../engine/dates'
import { MAX_DESCRIPTION_LENGTH } from '../application/entityValidation'
import { MAX_NOTES_LENGTH } from '../application/transactionValidation'
import { AMOUNT_SIGN_MESSAGE, amountSignAllowed } from './amountSign'
import { isBudgetMonth } from './budgetMonth'
import { readCsvRows, WRONG_COLUMNS, type CsvProblem, type CsvRow } from './csvRows'
import { EXPORT_CSV_COLUMNS, EXPORT_CSV_HEADER, EXPORT_CSV_TYPES } from './exportCsvFormat'

export { EXPORT_CSV_HEADER } from './exportCsvFormat'

export interface ParsedExportRow {
  input: NewTransaction
  /** The line of the file it starts on. */
  line: number
  /** The line it ends on, which is a later one when its text has line breaks. */
  lastLine: number
}

export type ParseExportError = CsvProblem

export interface ParseExportResult {
  rows: ParsedExportRow[]
  errors: ParseExportError[]
}

const VALID_TYPES = new Set<TxnType>(EXPORT_CSV_TYPES)

function resolveName<T extends { name: string; id: number }>(
  items: T[],
  name: string,
  label: string,
  line: number,
): { id: number } | ParseExportError {
  const match = items.find((i) => i.name === name)
  if (!match) return { line, message: `Unknown ${label}: ${name}` }
  return { id: match.id }
}

function parseAmount(
  raw: string | undefined,
  line: number,
): number | ParseExportError {
  const amountCents = Number(raw)
  if (!Number.isFinite(amountCents) || amountCents === 0) {
    return { line, message: 'Skipped zero or invalid amount' }
  }
  // The server refuses a fraction of a cent for every row, so the file's own line says so
  // here rather than the whole batch failing on a position in the parsed list.
  if (!Number.isInteger(amountCents)) return { line, message: 'Amount must be a whole number of cents' }
  return amountCents
}

function parseType(
  raw: string | undefined,
  line: number,
): TxnType | ParseExportError {
  const type = (raw ?? '').toLowerCase() as TxnType
  if (!VALID_TYPES.has(type)) return { line, message: `Invalid type: ${raw}` }
  return type
}

function isParseError(value: unknown): value is ParseExportError {
  return typeof value === 'object' && value !== null && 'message' in value
}

function resolveRowRefs(
  fields: string[],
  line: number,
  dataset: ExpenseDataset,
): { categoryId: number; accountId: number; type: TxnType; amountCents: number } | ParseExportError {
  const [, , , , rawCategoryName, rawAccountName, typeRaw, amountRaw] = fields
  // Exports guard a leading formula trigger; undo it so names still match the dataset.
  const categoryName = unguardCsvValue(rawCategoryName ?? '')
  const accountName = unguardCsvValue(rawAccountName ?? '')
  const amount = parseAmount(amountRaw, line)
  if (isParseError(amount)) return amount
  const category = resolveName(dataset.categories, categoryName, 'category', line)
  if ('message' in category) return category
  const account = resolveName(dataset.accounts, accountName, 'account', line)
  if ('message' in account) return account
  const type = parseType(typeRaw, line)
  if (isParseError(type)) return type
  // Only an investment may be negative (a withdrawal). The server refuses the whole batch on
  // any other negative row, so it is caught here, where the row still has its line number.
  if (!amountSignAllowed(amount, type)) return { line, message: AMOUNT_SIGN_MESSAGE }
  return { categoryId: category.id, accountId: account.id, type, amountCents: amount }
}

/** The server's limits, measured as it measures them: the description trimmed, the note as it is. */
function lengthProblem(
  description: string,
  notes: string | undefined,
  line: number,
): ParseExportError | null {
  if (description.trim().length > MAX_DESCRIPTION_LENGTH) {
    return { line, message: `Description is longer than ${MAX_DESCRIPTION_LENGTH} characters` }
  }
  if (notes && notes.length > MAX_NOTES_LENGTH) {
    return { line, message: `Note is longer than ${MAX_NOTES_LENGTH.toLocaleString('en-US')} characters` }
  }
  return null
}

/** A comma in a text without quotes moves the columns after it along by one, which an empty note leaves room for. */
const isMovedAlong = (fields: string[]): boolean =>
  fields.length > EXPORT_CSV_COLUMNS.length && VALID_TYPES.has(fields[7] as TxnType)

function parseRow(
  { fields, line, lastLine }: CsvRow,
  dataset: ExpenseDataset,
): ParsedExportRow | ParseExportError {
  const [, date, budgetMonth, rawDescription] = fields
  if (isMovedAlong(fields)) return { line, message: WRONG_COLUMNS }
  const refs = resolveRowRefs(fields, line, dataset)
  if ('message' in refs) return refs
  if (!date || !budgetMonth) return { line, message: 'date and budget_month are required' }
  // The server checks the same and refuses the whole request over one row, under its place in the request rather than
  // its line in the file. Here the line alone is skipped, and named.
  if (parseIsoDate(date) === null) return { line, message: `Invalid date: ${date} (expected YYYY-MM-DD)` }
  if (!isBudgetMonth(budgetMonth)) return { line, message: `Invalid budget month: ${budgetMonth} (expected YYYY-MM)` }
  const description = unguardCsvValue(rawDescription ?? '')
  const notes = fields[10]?.trim() ? unguardCsvValue(fields[10]) : undefined
  const tooLong = lengthProblem(description, notes, line)
  if (tooLong) return tooLong
  return {
    line,
    lastLine,
    input: {
      date,
      budgetMonth,
      description,
      categoryId: refs.categoryId,
      accountId: refs.accountId,
      type: refs.type,
      amountCents: refs.amountCents,
      cancelled: fields[9] === '1',
      ...(notes ? { notes } : {}),
    },
  }
}

/** Parse export-format CSV text into new-transaction inputs. */
export function parseExportCsv(
  text: string,
  dataset: ExpenseDataset,
): ParseExportResult {
  const whole = text.trimStart()
  const [header = ''] = whole.split('\n', 1)
  if (header.trim() !== EXPORT_CSV_HEADER) {
    return {
      rows: [],
      errors: [{ line: 1, message: `Expected header: ${EXPORT_CSV_HEADER}` }],
    }
  }
  const rows: ParsedExportRow[] = []
  const errors: ParseExportError[] = []
  // A file whose lines end as Windows ends them was saved by something that did the same to the line breaks in its text.
  for (const read of readCsvRows(header.endsWith('\r') ? whole.replace(/\r\n/g, '\n') : whole)) {
    const parsed = 'message' in read ? read : parseRow(read, dataset)
    if ('message' in parsed) errors.push(parsed)
    else rows.push(parsed)
  }
  return { rows, errors }
}
