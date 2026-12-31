import type { LineReading, ScenarioLine } from './heroLegendState'
import { yearLabel } from '../yearLabel'

/** How far the title reads the line: its own years, or the calendar year where the axis is a calendar. */
export type TitleSpan = { years: number } | { calendarYear: string }

/** What the hero's title says, read from what the chart draws for the line being edited. */
export interface TitleReading {
  /** The open scenario's name as its chip has it; null for the unsaved draft. */
  name: string | null
  /** Its value at the window's end, or its last one where it ends before the window does. */
  endCents: number
  /** Its figure on the day it starts, which says whether it went up. */
  startCents: number
  span: TitleSpan
  /** The year read is the line's first: it has only its starting figure there, so it neither reaches nor ends. */
  atStart?: boolean
}

/**
 * Where the title may cut the name to keep its figure in view: nowhere, only on a wide screen (where the title keeps to
 * one line), or also on a phone (where the name keeps to two lines and the rest takes the third).
 */
export type NameCut = 'never' | 'wide' | 'always'

/** The title as a sentence around its figure, which the card sets as a figure. */
export interface TitleWords {
  name: string
  /** What follows the name up to the figure, with the space before it: " reaches ". */
  lead: string
  figure: string
  after: string
  cut: NameCut
  /** The figure's place holds a word, not an amount: it is set quieter. */
  noFigure?: true
}

/** A phone keeps a name this long to two lines; a shorter one wraps whole. */
const PHONE_CUT_FROM = 46
/**
 * No cut leaves fewer letters than this of a name (a wide screen keeps at least 8em of it, about 15), so two names
 * that start alike for this long are never cut.
 */
const ALIKE_FOR = 14

function sharedStart(
  a: string,
  b: string,
): number {
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1
  return i
}

/**
 * Where the title may cut `name`: never where another scenario's name starts the same way for long enough that the
 * two could read alike once cut, and on a phone only a name long enough that it would push the figure to a fourth
 * line.
 */
export function nameCut(
  name: string,
  others: readonly string[],
): NameCut {
  if (others.some((other) => other !== name && sharedStart(other, name) >= ALIKE_FOR)) return 'never'
  return name.length >= PHONE_CUT_FROM ? 'always' : 'wide'
}

function firstValue(values: readonly (number | undefined)[]): number | undefined {
  return values.find((v) => v !== undefined)
}

/**
 * What the chart draws for the line being edited, in the view's money, read at `readIndex`: the year the chips above it
 * rest on, so the title and the chip say the same figure. Where the line has ended before that year, or not started by
 * it, its own last figure and its own end. Whether it went up is read against its own start, not the first year the
 * window holds: a window that holds only a later plan's first year would otherwise say it ends where it starts. Null with
 * no such line.
 */
export function titleReading(
  {
    lines,
    readings,
    years,
    calendarOrigin,
  }: {
    lines: ScenarioLine[]
    readings: LineReading[]
    years: number[]
    calendarOrigin: string | null
  },
  name: string | null,
  readIndex: number,
): TitleReading | null {
  const index = lines.findIndex((line) => line.scenarioId === null)
  const line = lines[index]
  const reading = readings[index]
  const readYear = years[readIndex]
  if (!line || !reading || readYear === undefined) return null
  const startCents = reading.first ?? firstValue(reading.values) ?? reading.last
  if (startCents === undefined) return null
  const atRead = reading.values[readIndex]
  if (atRead !== undefined) {
    const span = calendarOrigin
      ? { calendarYear: yearLabel(readYear, calendarOrigin) }
      : { years: readYear - line.offsetYears }
    return { name, endCents: atRead, startCents, span, ...(readYear === line.offsetYears ? { atStart: true } : {}) }
  }
  return { name, startCents, ...ownEnd(line, reading, startCents, calendarOrigin) }
}

/** A line's own last figure and its own end, for a year it has not reached or has gone past. */
function ownEnd(
  line: ScenarioLine,
  reading: LineReading,
  startCents: number,
  calendarOrigin: string | null,
): { endCents: number; span: TitleSpan } {
  const endCents = reading.last ?? [...reading.values].reverse().find((v) => v !== undefined) ?? startCents
  const span = calendarOrigin && line.endsIn ? { calendarYear: line.endsIn } : { years: line.params.horizonYears }
  return { endCents, span }
}

function yearsWord(years: number): string {
  return `${years} ${years === 1 ? 'year' : 'years'}`
}

/**
 * The result of the line being edited, as one sentence: "Path A reaches 8,08M € invested in 30 years". It says
 * "ends at" for a line that ends no higher than it starts (a purchase or a withdrawal took more than it grew),
 * "stays at" for one that never has anything in it, and "starts with" where the year read is its first.
 */
export function heroTitleWords(
  reading: TitleReading,
  money: (cents: number) => string,
  others: readonly string[] = [],
): TitleWords {
  const subject = reading.name ?? 'The unsaved draft'
  const { span } = reading
  if (reading.atStart) {
    const year = 'calendarYear' in span ? ` in ${span.calendarYear}` : ''
    return {
      name: subject,
      lead: ' starts with ',
      figure: money(reading.endCents),
      after: ` invested${year}`,
      cut: nameCut(subject, others),
    }
  }
  const empty = reading.endCents === 0 && reading.startCents === 0
  const verb = empty ? 'stays at' : reading.endCents > reading.startCents ? 'reaches' : 'ends at'
  const when =
    'years' in span
      ? `${empty ? 'for' : 'in'} ${yearsWord(span.years)}`
      : `${empty ? 'until' : verb === 'reaches' ? 'by' : 'in'} ${span.calendarYear}`
  return {
    name: subject,
    lead: ` ${verb} `,
    figure: money(reading.endCents),
    after: ` invested ${when}`,
    cut: nameCut(subject, others),
  }
}

/**
 * The title while the line it is about is hidden: it says so, and gives no figure for a line that is not drawn. The word
 * stands where the figure does, so the chips and the chart under the title stay where they are as a tap hides the line.
 */
export function hiddenTitleWords(
  name: string | null,
  others: readonly string[] = [],
): TitleWords {
  const subject = name ?? 'The unsaved draft'
  return {
    name: subject,
    lead: ' is ',
    figure: 'hidden',
    after: ' on the chart',
    cut: nameCut(subject, others),
    noFigure: true,
  }
}
