import { describe, expect, it } from 'vitest'
import { exportTransactionsCsv } from '#src/data/exportCsv.ts'
import { makeTransaction } from '#src/testing/factories.ts'
import type { ExpenseDataset, Transaction } from '../types'
import type { NewTransaction } from './dataSource'
import { defaultExpenseSettings } from '../engine'
import { guardCsvValue } from './csvFormulaGuard'
import { EXPORT_CSV_HEADER } from './exportCsvFormat'
import { parseExportCsv } from './parseExportCsv'

const DATASET: ExpenseDataset = {
  flags: [],
  labels: [],
  attachments: [],
  categories: [
    { id: 1, name: 'Groceries', monthlyBudgetCents: 0, sortOrder: 0, active: true },
    { id: 2, name: 'Eating out, "treats"', monthlyBudgetCents: 0, sortOrder: 1, active: true },
  ],
  accounts: [
    { id: 1, name: 'Main Debit', kind: 'debit', settlement: 'immediate', active: true },
    { id: 2, name: 'Card, blue', kind: 'credit', settlement: 'deferred', active: true },
  ],
  transactions: [],
  accountStatements: [],
  cashActuals: [],
  goalScenarios: [],
  installmentPlans: [],
  wealthAccounts: [],
  wealthCheckins: [],
  settings: defaultExpenseSettings(),
}

const ROW = (
  id: number,
  description: string,
  notes = '',
) => `${id},2026-10-0${id},2026-10,${description},Groceries,Main Debit,expense,${id}00,posted,0,${notes}`

const file = (...lines: string[]) => [EXPORT_CSV_HEADER, ...lines].join('\n')
const read = (text: string) => parseExportCsv(text, DATASET)
/** Each row read, as its first line, description and note. */
const seen = (text: string) => read(text).rows.map((r) => [r.line, r.input.description, r.input.notes])
const refused = (text: string) => read(text).errors.map((e) => [e.line, e.message])

const inputOf = (t: Transaction) => ({
  date: t.date,
  budgetMonth: t.budgetMonth,
  description: t.description,
  categoryId: t.categoryId,
  accountId: t.accountId,
  type: t.type,
  amountCents: t.amountCents,
  cancelled: t.cancelled,
  ...(t.notes?.trim() ? { notes: t.notes } : {}),
})

const TEXTS = [
  'Weekly shop',
  'Bread, milk, eggs',
  'Bread; milk; eggs',
  'A "fresh" loaf',
  '"Quoted" from its first letter',
  'ends in a "quote"',
  '"',
  '""',
  '","',
  ',',
  ', starts with a comma',
  'a,b,c,d,e,f,g,h,i,j,k,l',
  'first line\nsecond line',
  'first line\n\nthird line\n',
  '\nstarts with a line break',
  '\n"quoted" after one',
  'comma, "quote"\nand a line break; 🍞 and 👩‍👩‍👧',
  'old Mac\rline',
  'Windows\r\nline',
  '=1+1',
  '-5 off',
  "'=kept as typed",
  "'",
  ' spaces around ',
  '7,2026-10-07,2026-10,Lunch',
  'see\n7,2026-10-07,Lunch\nfor the rest',
  'see\na,b,c,d,e,f,g,h,i,j,k,l\nfor the rest',
  'Split\nAna, 12.50, paid\nLuis, 8, not yet',
  '🍕',
  'ñandú, café',
]

/** Dates and months as a person or a spreadsheet may leave them. The import refuses most of them, always by the line. */
const DATES = ['02-Oct-26', '', 'Oct 2 2026', '2 Oct 2026', 'yesterday', ' 2026-10-02 ', '2026-10-02 10:00', '2/10/26']
const MONTHS = ['2026-10', '2026-10', 'Oct-26', '']

describe('a value with line breaks', () => {
  it('is one row with the breaks kept, and the rows around it are read as ever', () => {
    const text = file(ROW(1, 'Taxi'), ROW(2, 'Lunch', '"with Ana\n\nand Luis"'), ROW(3, '"Two\nlines"'), ROW(4, 'Bus'))
    expect(seen(text)).toEqual([
      [2, 'Taxi', undefined],
      [3, 'Lunch', 'with Ana\n\nand Luis'],
      [6, 'Two\nlines', undefined],
      [8, 'Bus', undefined],
    ])
    expect(read(text).rows.map((r) => r.lastLine)).toEqual([2, 5, 7, 8])
    expect(refused(text)).toEqual([])
  })

  it('says what else is wrong with such a row once, on its first line', () => {
    const text = file(ROW(1, 'Taxi').replace('Groceries', 'Nope') + '"a\nb"', ROW(2, 'Bus'))
    expect(refused(text)).toEqual([[2, 'Unknown category: Nope']])
    expect(seen(text)).toEqual([[4, 'Bus', undefined]])
  })

  it('has them as they were when an editor saved the whole file with Windows line ends', () => {
    const text = file(ROW(1, 'Taxi', '"a\nb"'), ROW(2, 'Bus', 'c')).replace(/\n/g, '\r\n')
    expect(seen(text)).toEqual([
      [2, 'Taxi', 'a\nb'],
      [4, 'Bus', 'c'],
    ])
    expect(refused(text)).toEqual([])
  })

  it('ends its row on a line of its own where one line alone ends as Windows ends them', () => {
    expect(seen(file(ROW(1, 'Taxi', '"a\nb"\r'), ROW(2, 'Bus', 'c\r')))).toEqual([
      [2, 'Taxi', 'a\nb'],
      [4, 'Bus', 'c'],
    ])
  })
})

describe('every row the export writes', () => {
  it('comes back as it was, whatever its description and note hold', () => {
    const transactions = TEXTS.flatMap((notes, n) =>
      TEXTS.map((description, d) =>
        makeTransaction({
          id: n * TEXTS.length + d + 1,
          description,
          notes,
          categoryId: 1 + (d % 2),
          accountId: 1 + (n % 2),
          cancelled: d % 5 === 0,
        }),
      ),
    )
    const { rows, errors } = read(exportTransactionsCsv({ ...DATASET, transactions }))
    expect(errors).toEqual([])
    expect(rows.map((r) => r.input)).toEqual(transactions.map(inputOf))
  })

  it('is refused by name, never guessed at, when its note has a whole row of the file pasted into it', () => {
    const pasted = `see\n${ROW(7, 'Lunch')}`
    const transactions = [
      makeTransaction({ id: 1, description: 'Taxi', notes: pasted }),
      makeTransaction({ id: 2, description: 'Bus' }),
    ]
    const text = exportTransactionsCsv({ ...DATASET, transactions })
    expect(refused(text)).toEqual([
      [2, 'A quote on this line closes on line 3, past whole rows'],
      [3, 'In a quote opened on line 2'],
    ])
    expect(seen(text)).toEqual([[4, 'Bus', undefined]])
  })
})

describe('a stray quote', () => {
  it('refuses only its own line when nothing closes it', () => {
    for (const bad of [ROW(2, '"Lunch'), ROW(2, 'Lunch', '"'), ROW(2, 'Lunch', '"with Ana')]) {
      const text = file(ROW(1, 'Taxi'), bad, ROW(3, 'Bus'))
      expect(seen(text), bad).toEqual([
        [2, 'Taxi', undefined],
        [4, 'Bus', undefined],
      ])
      expect(refused(text), bad).toEqual([[3, 'A quote on this line is not closed']])
    }
  })

  it('refuses the lines of two rows that each have one, and joins neither to the other', () => {
    const text = file(ROW(5, '"Taxi'), ROW(6, '"Lunch'), ROW(7, 'Bus'))
    expect(seen(text)).toEqual([[4, 'Bus', undefined]])
    expect(refused(text).map(([line]) => line)).toEqual([2, 3])
  })

  it('leaves alone a real note of two lines further down', () => {
    const text = file(ROW(1, 'Taxi', '"'), ROW(2, 'Bus'), ROW(3, 'Lunch', '"with Ana\nand Luis"'), ROW(4, 'Tea'))
    expect(refused(text)).toEqual([[2, 'A quote on this line is not closed']])
    expect(seen(text)).toEqual([
      [3, 'Bus', undefined],
      [4, 'Lunch', 'with Ana\nand Luis'],
      [6, 'Tea', undefined],
    ])
  })

  it('leaves alone a note further down that begins with a line break, whose quote could close it', () => {
    const text = file(ROW(1, 'Taxi', '"'), ROW(2, 'Bus'), ROW(3, 'Lunch', '"\nwith Ana"'), ROW(4, 'Tea'))
    expect(refused(text)).toEqual([[2, 'A quote on this line is not closed']])
    expect(seen(text).map(([, description]) => description)).toEqual(['Bus', 'Lunch', 'Tea'])
  })

  it('refuses every line from one to another that closes it, as they may be rows or one long note', () => {
    const text = file(ROW(1, 'Taxi', '"'), ROW(2, 'Bus'), ROW(3, 'Lunch', '"'), ROW(4, 'Tea'))
    expect(refused(text).map(([line]) => line)).toEqual([2, 3, 4])
    expect(seen(text)).toEqual([[5, 'Tea', undefined]])
  })

  it('takes no row into the text of another, whatever its date, and names each', () => {
    for (const date of [...DATES, '2026-10-02']) {
      for (const month of MONTHS) {
        const other = (
          id: number,
          notes = '',
        ) => ROW(id, 'Lunch', notes).replace(/,[^,]*,2026-10,/, `,${date},${month},`)
        const text = file(ROW(1, 'Taxi', '"'), other(2), other(4, '"'), ROW(3, 'Bus'))
        expect(
          refused(text).map(([line]) => line),
          `${date} ${month}`,
        ).toEqual([2, 3, 4])
        expect(seen(text), `${date} ${month}`).toEqual([[5, 'Bus', undefined]])
      }
    }
  })

  it('takes none in that has lost its first columns or its last, or has nothing right but its id', () => {
    const lost = [
      ROW(2, 'Lunch', '"').replace(/^2,/, ''),
      ROW(2, 'Lunch', '"').replace(/^2,[^,]*,[^,]*,/, ''),
      '2,2026-10-02,2026-10,Lunch,Groceries"',
      '2,yesterday,October,"',
      '2,yesterday,October,Lunch,Groceries,Main Debit,spent,two,done,no,"',
    ]
    for (const row of lost) {
      const text = file(ROW(1, 'Taxi', '"'), row, ROW(3, 'Bus'))
      expect(
        refused(text).map(([line]) => line),
        row,
      ).toEqual([2, 3])
      expect(seen(text), row).toEqual([[4, 'Bus', undefined]])
    }
  })

  it('takes none into a description that a quote opens in one row and closes in the next', () => {
    const text = file(
      ROW(1, '"Taxi'),
      ROW(2, 'Lunch"').replace('2026-10-02,2026-10', 'yesterday,October'),
      ROW(3, 'Bus'),
    )
    expect(refused(text).map(([line]) => line)).toEqual([2, 3])
    expect(seen(text)).toEqual([[4, 'Bus', undefined]])
  })

  it('does not reach further than a note can be long', () => {
    const between = Array.from({ length: 60 }, (_, i) => ROW(1 + (i % 9), 'Bus'))
    const text = file(ROW(1, 'Taxi', '"'), ...between, ROW(3, 'Lunch', '"'), ROW(4, 'Tea'))
    expect(refused(text).map(([line]) => line)).toEqual([2, 63])
    expect(seen(text)).toHaveLength(61)
  })

  it('on every one of 5,000 lines is read as fast as a file without any', () => {
    // Reading from each quote to the end of the file took minutes; the time a test is given is the limit here.
    const text = file(...Array.from({ length: 5000 }, (_, i) => ROW(1 + (i % 9), '"Taxi', '"a ""b"" c')))
    expect(read(text).rows).toEqual([])
    expect(new Set(refused(text).map(([line]) => line)).size).toBe(5000)
  })

  it('is part of the text where it neither opens nor closes a value', () => {
    const text = file(ROW(1, '5" pipe', 'it"s'), ROW(2, '"Bread, "fresh" loaf"'), ROW(3, ' "Tea, green" '))
    expect(refused(text)).toEqual([])
    expect(seen(text)).toEqual([
      [2, '5" pipe', 'it"s'],
      [3, 'Bread, "fresh" loaf', undefined],
      [4, 'Tea, green', undefined],
    ])
  })

  it('that ends a value early with a comma after it leaves too many columns, and the line is refused', () => {
    expect(seen(file(ROW(1, '"Bread, "fresh", sliced"')))).toEqual([])
    expect(refused(file(ROW(1, '"Bread, "fresh", sliced"')))).toEqual([[2, 'Expected 11 columns']])
    expect(refused(file(ROW(1, 'Taxi', '"a", b"')))).toEqual([[2, 'Expected 11 columns']])
  })

  it('that ends a note early refuses its row also when the lines left over look like rows', () => {
    for (const rest of ['7,2026-10-07,Lunch\nfor the rest"', 'a,b,c,d,e,f,g,h,i,j,k,l\nfor the rest"']) {
      const text = file(ROW(1, 'Taxi'), ROW(2, 'Lunch', `"see"\n${rest}`), ROW(3, 'Bus'))
      expect(
        refused(text).map(([line]) => line),
        rest,
      ).toEqual([3, 4, 5])
      expect(
        seen(text).map(([, description]) => description),
        rest,
      ).toEqual(['Taxi', 'Bus'])
    }
  })

  it('that ends a note early refuses its row also when the lines left over are a list', () => {
    for (const note of ['"Split"\nAna, 12.50, paid\nLuis, 8, not yet"', 'Split\nAna, 12.50, paid\nLuis, 8, not yet"']) {
      const text = file(ROW(1, 'Taxi'), ROW(2, 'Lunch', note), ROW(3, 'Bus'))
      expect(
        refused(text).map(([line]) => line),
        note,
      ).toEqual([3, 4, 5])
      expect(
        seen(text).map(([, description]) => description),
        note,
      ).toEqual(['Taxi', 'Bus'])
    }
  })

  it('does not close on the quote that opens the next row’s text, when that begins with a line break', () => {
    const text = file(ROW(1, 'Taxi', '"'), ROW(2, '"\nwith Ana"'), ROW(3, 'Bus'))
    expect(refused(text)).toEqual([[2, 'A quote on this line is not closed']])
    expect(seen(text).map(([, description]) => description)).toEqual(['\nwith Ana', 'Bus'])
  })

  it('leaves the row before it alone when its own text goes on over lines', () => {
    const text = file(ROW(1, 'Taxi', '"a, b"'), ROW(2, '"Lun"ch\nwith Ana"'), ROW(3, 'Bus'))
    expect(refused(text).map(([line]) => line)).toEqual([3, 4])
    expect(seen(text).map(([, description]) => description)).toEqual(['Taxi', 'Bus'])
  })

  it('that ends a note early refuses its row, not only the lines left over', () => {
    for (const end of ['"', '" ', '"\r']) {
      const text = file(ROW(1, 'Taxi'), ROW(2, 'Lunch', `"with Ana${end}\nand Luis\nand Eva"`), ROW(3, 'Bus'))
      expect(refused(text)).toEqual([
        [3, 'The lines after this one look like the rest of its text'],
        [4, 'Expected 11 columns'],
        [5, 'Expected 11 columns'],
      ])
      expect(seen(text).map(([, description]) => description)).toEqual(['Taxi', 'Bus'])
    }
  })
})

describe('a line that is no row', () => {
  it('is refused by itself, and the row before it stays', () => {
    const text = file(ROW(1, 'Taxi'), 'Total of the month', ROW(2, 'Bus'))
    expect(refused(text)).toEqual([[3, 'Expected 11 columns']])
    expect(seen(text)).toHaveLength(2)
  })

  it('may have more columns than the format only when they are empty, as a spreadsheet leaves them', () => {
    expect(seen(file(`${ROW(1, 'Taxi')},, `))).toHaveLength(1)
    expect(refused(file(ROW(1, 'Bread, milk'), ROW(2, 'Bread, milk, eggs'), ROW(3, 'Bus', 'a, b')))).toEqual([
      [2, 'Expected 11 columns'],
      [3, 'Expected 11 columns'],
      [4, 'Expected 11 columns'],
    ])
  })
})

/** The same numbers on every run, so a file that fails can be read again. */
function randomFrom(seed: number): (below: number) => number {
  let state = seed
  return (below) => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below
  }
}

const FILES = Number(process.env.STRAY_QUOTE_FILES ?? 200)
const ROWS = 500
/** Where the description, the category, the account and the note are among the columns. */
const TEXT_COLUMNS = [3, 4, 5, 10]

interface Damage {
  strays: number
  /** One quote is taken out of a row and not put in. */
  isTaken?: boolean
  /** How many rows in ten have a date and a month of `DATES` and `MONTHS`. */
  otherDates?: number
}

/** The export of 500 rows, with a quote put somewhere in a text column of `strays` of them, or one taken out. */
function fileWithStrays(
  seed: number,
  { strays, isTaken = false, otherDates = 0 }: Damage,
) {
  const next = randomFrom(seed)
  const someText = () => TEXTS[next(TEXTS.length)]!
  const transactions = Array.from({ length: ROWS }, (_, i) =>
    makeTransaction({
      id: i + 1,
      amountCents: i + 1,
      description: someText(),
      ...(next(2) ? { notes: someText() } : {}),
      categoryId: 1 + next(2),
      accountId: 1 + next(2),
    }),
  )
  const written = transactions.map((t) =>
    exportTransactionsCsv({ ...DATASET, transactions: [t] }).slice(EXPORT_CSV_HEADER.length + 1),
  )
  const [date, month] = [DATES[next(DATES.length)]!, MONTHS[next(MONTHS.length)]!]
  const isOtherDate = written.map(() => next(10) < otherDates)
  for (const [i, row] of written.entries()) {
    if (isOtherDate[i]) written[i] = row.replace(/^(\d+),[^,]*,[^,]*/, `$1,${date},${month}`)
  }
  const hits = new Set<number>()
  while (hits.size < strays) hits.add(next(ROWS))
  for (const hit of hits) {
    const columns = written[hit]!.match(/(?:"(?:[^"]|"")*"|[^",]*)(?:,|$)/g)!.slice(0, 11)
    const texts = columns.map((column) => column.replace(/,$/, ''))
    const column = TEXT_COLUMNS[next(TEXT_COLUMNS.length)]!
    const text = texts[column]!
    const quotes = [...text.matchAll(/"/g)].map((quote) => quote.index)
    const at = isTaken && quotes.length > 0 ? quotes[next(quotes.length)]! : next(text.length + 1)
    texts[column] = isTaken
      ? text.slice(0, at) + text.slice(at).replace(/^"/, '')
      : `${text.slice(0, at)}"${text.slice(at)}`
    written[hit] = texts.join(',')
  }
  let line = 2
  const rows = transactions.map((transaction, i) => {
    const first = line
    line += written[i]!.split('\n').length
    return { transaction, isHit: hits.has(i), isOtherDate: isOtherDate[i]!, text: written[i]!, first }
  })
  return { text: file(...written), rows }
}

const withoutQuotes = (text = '') => text.replace(/"/g, '')

/** Whether a row with a stray quote in it was read with all its text. */
function isWhole(
  is: NewTransaction,
  was: NewTransaction,
): boolean {
  // The apostrophe the export puts before a "=" stays when the stray quote is between the two.
  const isText = (
    now = '',
    then = '',
  ) => [then, guardCsvValue(then)].some((text) => withoutQuotes(text) === withoutQuotes(now))
  const { description, notes, ...rest } = is
  const { description: descriptionWas, notes: notesWas, ...restWas } = was
  return (
    isText(description, descriptionWas) && isText(notes, notesWas) && JSON.stringify(rest) === JSON.stringify(restWas)
  )
}

/** The rows of `made` that were read as something they do not say, or left out without a word. */
function harmDone(
  { text, rows }: ReturnType<typeof fileWithStrays>,
  mayRefuseOthers: boolean,
) {
  const { rows: found, errors } = read(text)
  const at = new Map(found.map((r) => [r.line, r.input]))
  const named = new Set(errors.map((e) => e.line))
  const made = found
    .filter((r) => !rows.some(({ first }) => first === r.line))
    .map((r) => ({ line: r.line, what: 'made up' }))
  const wrong = rows.flatMap(({ transaction, isHit, isOtherDate, first, text: row }) => {
    const [is, was] = [at.get(first), inputOf(transaction)]
    // Its date may be refused, so it only has to be there or named, with no other text than its own.
    if (isOtherDate && (is ? isWhole({ ...is, date: was.date, budgetMonth: was.budgetMonth }, was) : named.has(first)))
      return []
    if (is && (isHit ? isWhole(is, was) : JSON.stringify(is) === JSON.stringify(was))) return []
    if (!is && named.has(first) && (isHit || mayRefuseOthers)) return []
    return [{ line: first, what: is ? 'read as something else' : 'left out', row }]
  })
  return [...made, ...wrong]
}

const harmIn = (
  files: number,
  damage: Damage,
) =>
  Array.from({ length: files }, (_, seed) =>
    harmDone(fileWithStrays(seed, damage), damage.strays > 1).map((harm) => ({ seed, ...harm })),
  ).flat()

describe('stray quotes in random texts of a file of 500 rows', () => {
  it('change no other row when there is one, and its own is read as its text says or refused by its line', () => {
    expect(harmIn(FILES, { strays: 1 })).toEqual([])
  })

  it('do no more when it is a quote that is missing', () => {
    expect(harmIn(FILES / 4, { strays: 1, isTaken: true })).toEqual([])
  })

  it('change no row without naming it when there are more', () => {
    expect(harmIn(FILES / 4, { strays: 2 })).toEqual([])
    expect(harmIn(FILES / 4, { strays: 20 })).toEqual([])
  })

  it('take no row with them, whatever its date', () => {
    for (const otherDates of [3, 10]) {
      for (const strays of [2, 20, 250]) expect(harmIn(FILES / 8, { strays, otherDates })).toEqual([])
    }
  })
})
