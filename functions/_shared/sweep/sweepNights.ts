/**
 * How many nights in a row Keel has had no answer from Apple about a person who is due: kept each night, safely, but
 * stuck until somebody looks. The count is carried from one night's stored report to the next (`unanswered`), so it
 * needs no table: a night is read from the report of the day before, and a night with no readable report starts the
 * count again. A night that did not ask about them (a step failed, too many were due, or an error stopped them) neither
 * adds a night nor ends the count.
 */
import { reportKey, STUCK_AFTER_NIGHTS, type PersonLine, type SweepReport } from './sweepReport'

export const NOT_SET_UP = 'Apple is not set up, so their subscription could not be asked about'
export const NO_ANSWER = 'Apple could not answer about their subscription'
export const NOT_STORED = 'Apple’s answer about them was not stored tonight'
/** Why a person is kept for want of an answer from Apple, which may never come: those nights are counted. */
export const UNANSWERED: ReadonlySet<string> = new Set([NOT_SET_UP, NO_ANSWER, NOT_STORED])

/** The `why` of everyone listed on a night when more were due than the limit: Apple was not asked about them. */
export const TOO_MANY_DUE = 'too many are due tonight'

export type Nights = ReadonlyMap<number, number>

const DAY_MS = 86_400_000

/** The counts the night before `date` left, or none when its report is missing or cannot be read. */
export async function nightsBefore(
  bucket: R2Bucket | undefined,
  date: string,
): Promise<Nights> {
  if (!bucket) return new Map()
  const before = new Date(Date.parse(`${date}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10)
  try {
    const stored = await bucket.get(reportKey(before))
    if (stored === null) return new Map()
    const { unanswered } = JSON.parse(await stored.text()) as Partial<SweepReport>
    // Only an object keyed by account number as this file writes it: an array or a key such as "02" is a reshaped file.
    if (typeof unanswered !== 'object' || unanswered === null || Array.isArray(unanswered)) return new Map()
    return new Map(
      Object.entries(unanswered).flatMap(([person, nights]) =>
        /^[1-9]\d*$/.test(person) && Number.isSafeInteger(nights) && nights > 0
          ? [[Number(person), nights] as const]
          : [],
      ),
    )
  } catch (error) {
    console.warn(`sweep: the report of ${before} could not be read, so Apple's silence is counted from tonight`, error)
    return new Map()
  }
}

/** Tonight counted for a person kept for want of an answer from Apple, and said plainly once they are stuck. */
export function counted(
  line: PersonLine,
  before: Nights,
): PersonLine {
  if (line.outcome !== 'kept' || !UNANSWERED.has(line.why)) return line
  const nights = (before.get(line.person) ?? 0) + 1
  if (nights < STUCK_AFTER_NIGHTS) return { ...line, unansweredNights: nights }
  return { ...line, unansweredNights: nights, why: `${line.why}; no answer from Apple ${nights} nights in a row` }
}

/**
 * What tonight leaves for tomorrow: tonight's counts, and the counts of anyone tonight did not ask Apple about (listed as
 * too many, stopped by an error, or after a step that failed).
 */
export function nightsAfter(
  report: SweepReport,
  before: Nights,
): Record<string, number> {
  const after: Record<string, number> = {}
  const asked = new Set<number>()
  const notAsked = new Set<number>()
  for (const line of report.people) {
    if (line.why === TOO_MANY_DUE || line.error !== undefined) {
      notAsked.add(line.person)
      continue
    }
    asked.add(line.person)
    if (line.unansweredNights !== undefined) after[line.person] = line.unansweredNights
  }
  for (const [person, nights] of before) {
    if (!asked.has(person) && (report.failed !== null || notAsked.has(person))) after[person] = nights
  }
  return after
}
