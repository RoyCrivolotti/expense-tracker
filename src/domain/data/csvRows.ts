/**
 * Splits a CSV in the export's format into its rows, where a quoted value may hold line breaks. What a stray quote
 * could join or cut is refused by its line, never guessed at: no other row is read differently because of one.
 */
import { MAX_NOTES_LENGTH } from '../application/transactionValidation'
import { EXPORT_CSV_COLUMNS, EXPORT_CSV_TYPES } from './exportCsvFormat'

/** A row, and the first and last line of the file it is on, counted from 1. */
export interface CsvRow {
  line: number
  lastLine: number
  fields: string[]
}

export interface CsvProblem {
  line: number
  message: string
}

const COLUMNS = EXPORT_CSV_COLUMNS.length
/** One more than a note, for the apostrophe the export puts before a value a spreadsheet would run as a formula. */
const LONGEST_VALUE = MAX_NOTES_LENGTH + 1
/** Longer than any row, with all four of its texts at that length and every character doubled. */
const LONGEST_ROW = 10 * LONGEST_VALUE

const NOT_CLOSED = 'A quote on this line is not closed'
export const WRONG_COLUMNS = `Expected ${COLUMNS} columns`

/** A value as the export writes it, and what ends it. A quote inside a quoted value is doubled. */
const EXPORTED_VALUE = /(?:"([^"]*(?:""[^"]*)*)"|([^",\r\n]*))(,|\r?\n|\r?$)/y

/**
 * A value in one line, as a person may have typed it: spaces around the quotes, and a quote that is not doubled and
 * neither opens nor closes the value, which is then part of the text (`5" pipe`, `"Bread, "fresh" loaf"`).
 */
const TYPED_VALUE = /(?:[ \t]*"([^"]*(?:(?:""|"(?!"|[ \t]*(?:,|$)))[^"]*)*)"[ \t]*|((?![ \t]*")[^,]*))(,|$)/y

const isOdd = (n: number): boolean => n % 2 === 1
const quotesIn = (line: string): number => line.split('"').length - 1

const isId = (cell = ''): boolean => /^\s*\d*\s*$/.test(cell)
const isMonth = (cell = ''): boolean => /^\s*\d{4}-\d{1,2}\s*$/.test(cell)
const isDate = (cell = ''): boolean => /^\s*\d{1,4}([-/. ])\w{1,9}\1\d{1,4}\b/.test(cell)

/** Two of the three things a row begins with: an id or none, a date, a budget month. A list in a note can have one. */
function startsRow(line: string): boolean {
  const [id, date, month, more] = line.split(',')
  return more !== undefined && [isId(id), isDate(date), isMonth(month)].filter(Boolean).length > 1
}

/** The last columns of a row: a type and an amount, or an amount, a status and whether it is cancelled. */
const ROW_END = new RegExp(`(^|,)(${EXPORT_CSV_TYPES.join('|')}),-?[\\d.]+,|,-?[\\d.]+,\\w+,[01](,|$)`, 'i')

/** Whether a line has one sure sign of being a row, or of being the end of one, or all the columns and a likely one. */
function mayBeRow(line: string): boolean {
  if (ROW_END.test(line)) return true
  const cells = line.split(',')
  return cells.length < COLUMNS ? startsRow(line) && isMonth(cells[2]) : startsRow(line) || isId(cells[0])
}

/**
 * Whether rows of the file may be inside a quoted value. The signs of a row are taken one by one, since the import would
 * have refused a row for a date it cannot read, and would say nothing of one that went into the text of another.
 */
function mayHoldRows(value: string): boolean {
  const [own = '', ...after] = value.split('\n')
  if (after.length === 0) return false
  // The rest of its own row, then: the quote was in the middle of it.
  if (ROW_END.test(own) || after.some(mayBeRow)) return true
  // A row up to its description, when that begins with a line break: the quote that opens it would close this one.
  const last = after.at(-1)!
  const [id, , , ...rest] = last.split(',')
  return /,\s*$/.test(last) && (startsRow(last) || (isId(id) && rest.length === 1))
}

/** The values from the start of `text` to the one that ends a row, and where that is. Null if one of them is not read. */
function valuesFrom(
  text: string,
  value: RegExp,
): { fields: string[]; end: number } | null {
  const fields: string[] = []
  value.lastIndex = 0
  for (;;) {
    const match = value.exec(text)
    if (!match) return null
    fields.push(match[1]?.replace(/""/g, '"') ?? match[2] ?? '')
    if (match[3] !== ',') return { fields, end: value.lastIndex }
  }
}

/** One line read by itself. Columns past the last are allowed only empty, as a spreadsheet can leave them. */
function readLine(
  text: string,
  line: number,
): CsvRow | CsvProblem {
  const read = valuesFrom(text, TYPED_VALUE)
  if (!read) return { line, message: NOT_CLOSED }
  const { fields } = read
  if (fields.length < COLUMNS || fields.slice(COLUMNS).some((extra) => extra.trim())) {
    return { line, message: WRONG_COLUMNS }
  }
  return { line, lastLine: line, fields }
}

/** The lines of a file, with where each starts in its text. */
interface Lines {
  text: string
  lines: string[]
  starts: number[]
}

/**
 * The row that starts on `line` and goes on over the ones after it, or the problems of all its lines, or null when it is
 * not such a row and the line has to be read by itself.
 *
 * Two stray quotes, or one and a value that begins with a line break, can enclose whole rows and still look like one long
 * note. A note can also have a row pasted into it, and the two files can be the same to the last byte, so neither is
 * assumed: every line is refused. What follows tells most strays apart, as they leave the rest of a value behind them.
 */
function readAcross(
  { text, lines, starts }: Lines,
  line: number,
): CsvRow | CsvProblem[] | null {
  const start = starts[line - 1]!
  // Only as far as a row can go, or a file with a stray quote on every line would be read to its end from each of them.
  const read = valuesFrom(text.slice(start, start + LONGEST_ROW), EXPORTED_VALUE)
  if (read?.fields.length !== COLUMNS || read.end === LONGEST_ROW) return null
  let lastLine = line
  while (lastLine < lines.length && starts[lastLine]! < start + read.end) lastLine++
  if (!read.fields.some(mayHoldRows)) return { line, lastLine, fields: read.fields }

  const next = lines.slice(lastLine).find((after) => after.trim())
  const isStray = next !== undefined && !startsRow(next) && !isId(next.split(',', 1)[0])
  if (isStray || read.fields.some((value) => value.length > LONGEST_VALUE)) return null
  return Array.from({ length: lastLine - line + 1 }, (_, i) => ({
    line: line + i,
    message:
      i === 0
        ? `A quote on this line closes on line ${lastLine}, past whole rows`
        : `In a quote opened on line ${line}`,
  }))
}

/** The problems of a row whose text was cut short: a stray quote closed it early, and what was read is not the whole. */
const cutShort = ({ line, lastLine }: CsvRow): CsvProblem[] =>
  Array.from({ length: lastLine - line + 1 }, (_, i) => ({
    line: line + i,
    message: 'The lines after this one look like the rest of its text',
  }))

/** Whether a line that is no row belongs to one that starts on it or ends on it, and not to the note of the row before. */
const isOfItsOwnRow = (line: string): boolean => mayBeRow(line) || (startsRow(line) && line.includes('"'))

/** Each line of `text` with where it starts. */
function linesOf(text: string): Lines {
  const lines = text.split('\n')
  const starts: number[] = []
  let at = 0
  for (const line of lines) {
    starts.push(at)
    at += line.length + 1
  }
  return { text, lines, starts }
}

/** The rows of `text` after its header, and the lines that could not be read, in the order of the file. */
export function readCsvRows(text: string): (CsvRow | CsvProblem)[] {
  const file = linesOf(text)
  const read: (CsvRow | CsvProblem)[] = []
  /** Where in `read` the last row is, while only lines that may be the rest of its text have come after it. */
  let before = -1
  let next = 2
  for (const [index, raw] of file.lines.entries()) {
    const line = index + 1
    const own = raw.replace(/\r$/, '')
    if (line < next || !own.trim()) continue
    const hasOpenQuote = isOdd(quotesIn(own))
    const found = [(hasOpenQuote && readAcross(file, line)) || readLine(own, line)].flat()
    const last = found.at(-1)!
    if ('fields' in last) {
      next = last.lastLine + 1
      before = read.length
    } else {
      next = last.line + 1
      if (isOfItsOwnRow(own)) before = -1
      else if (hasOpenQuote && before >= 0) {
        read.splice(before, 1, ...cutShort(read[before] as CsvRow))
        before = -1
      }
    }
    read.push(...found)
  }
  return read
}
