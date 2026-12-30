import type { ParsedExportRow, ParseExportResult } from '#src/domain/data/parseExportCsv.ts'
import type { ImportReach } from './importInChunks'
import type { ImportNote } from './importNote'

/** A number worked out from a row (FNV-1a), to find it in a file again. The row cannot be read back from it. */
function markOf(row: ParsedExportRow | undefined): number {
  if (!row) return 0
  let mark = 2166136261
  for (const char of JSON.stringify(row.input)) mark = Math.imul(mark ^ char.codePointAt(0)!, 16777619)
  return mark >>> 0
}

/** The last line of the first `count` rows: a row whose text has line breaks goes on past the one it starts on. */
const lineOf = (
  { rows }: ParseExportResult,
  count: number,
): number => rows[count - 1]?.lastLine ?? 0

export function noteOf(
  file: ParseExportResult,
  { saved, maybe }: ImportReach,
  sizes = [file.rows.length],
  firsts = [markOf(file.rows[0])],
): ImportNote {
  const { rows, errors } = file
  const maybeLine = lineOf(file, maybe)
  return {
    total: rows.length,
    saved,
    savedLine: lineOf(file, saved),
    maybe,
    maybeLine,
    skipped: errors.filter(({ line }) => line < maybeLine).length,
    sizes,
    firsts,
    before: markOf(rows[saved - 1]),
    next: markOf(rows[saved]),
    upTo: markOf(rows[maybe - 1]),
    last: markOf(rows.at(-1)),
    earlier: false,
  }
}

/** `unread` of the rows up to `saved` are not: they could not be read when the import ran, and can be now. */
export interface ReachInFile extends ImportReach {
  unread?: number
}

/** The reach in a file that has saved rows and more besides, where the rows saved can be told from those that were not. */
function reachBesideMore(
  { saved, maybe, skipped, before, next }: ImportNote,
  marks: number[],
): ReachInFile | null {
  const end = marks.findIndex((mark, i) => mark === next && marks[i - 1] === before)
  const unread = end - saved
  return maybe === saved && unread >= 0 && unread <= skipped ? { saved: end, maybe: end, unread } : null
}

/** The reach in a file without saved rows: those in doubt are its first, or have been taken out too. */
function reachInRest(
  { total, saved, maybe, next, upTo }: ImportNote,
  marks: number[],
): ReachInFile | null {
  const inDoubt = maybe - saved
  const noDoubt = marks.length < total - saved && !marks.includes(next) && !marks.includes(upTo)
  if (inDoubt === 0 || noDoubt) return { saved: 0, maybe: 0 }
  return marks[inDoubt - 1] === upTo ? { saved: 0, maybe: inDoubt } : null
}

/**
 * How much of `file` the import `note` is of has saved, or null when it is another file, or one it is not certain of.
 * It may be the file that was imported, or that file without the rows that were saved, as the note advises. Its rows may
 * have changed since: the one that was refused put right or taken out, and ones that could not be read readable.
 *
 * Saved rows left in a file by deleting too few lines, or the wrong ones, are the first of them or the last, so a file
 * with neither has none. One that does not go on to the last row of the import may lack others that are not saved.
 */
export function reachIn(
  note: ImportNote,
  { rows }: ParseExportResult,
): ReachInFile | null {
  const { saved, sizes, firsts, before, next, last } = note
  const marks = rows.map(markOf)
  const left = note.total - saved
  const inDoubt = note.maybe - saved

  const ahead = marks.length - left
  const inPlace = marks[ahead] === next || marks[ahead - 1] === before
  if (sizes.includes(marks.length) && inPlace) return { saved: ahead, maybe: ahead + inDoubt }
  if (ahead === 0 && marks[0] === next) return { saved: 0, maybe: inDoubt }

  const toTheEnd = marks.at(-1) === last || (marks.includes(last) && marks.includes(next))
  if (!toTheEnd) return null
  const hasSaved = marks.some((mark) => mark === before || (mark !== next && firsts.includes(mark)))
  return hasSaved ? reachBesideMore(note, marks) : reachInRest(note, marks)
}

/**
 * The notes to keep while `file` is imported: `others`, of other files, and what `at` makes of how far it has got. An
 * import of the same file before this one saved what it saved, so the note never goes back.
 */
export function notesDuring(
  notes: readonly ImportNote[],
  file: ParseExportResult,
): { others: ImportNote[]; at: (reach: ImportReach) => ImportNote[] } {
  const known = notes.map((note) => ({ note, reach: reachIn(note, file) }))
  const others = known.filter(({ reach }) => !reach).map(({ note }) => ({ ...note, earlier: true }))
  const same = known.flatMap(({ note, reach }) => (reach ? [{ ...note, ...reach }] : []))
  const sizes = [...new Set([file.rows.length, ...same.flatMap((one) => one.sizes)])]
  const firsts = [...new Set([markOf(file.rows[0]), ...same.flatMap((one) => one.firsts)])]
  return {
    others,
    at: ({ saved, maybe }) => {
      const reach = {
        saved: Math.max(saved, ...same.map((one) => one.saved)),
        maybe: Math.max(maybe, ...same.map((one) => one.maybe)),
      }
      return [...others, noteOf(file, reach, sizes, firsts)]
    },
  }
}
