import type { ParseExportResult } from '#src/domain/data/parseExportCsv.ts'
import { noteOf, reachIn } from './importFile'
import { countOf } from './importInChunks'
import type { ImportNote } from './importNote'

const rows = (n: number): string => `${countOf(n)} ${n === 1 ? 'row' : 'rows'}`

/** How many rows are in the ledger, and how many may be. */
function stopped({ total, saved, maybe, earlier }: ImportNote): string {
  const known = `${countOf(saved)} of ${rows(total)} were saved`
  const which = maybe === total ? `its ${rows(total)}` : `the first ${countOf(maybe)} of ${rows(total)}`
  const how =
    maybe === saved
      ? known
      : saved > 0
        ? `${known}, and the ${maybe - saved === 1 ? 'last one' : `next ${countOf(maybe - saved)}`} may have been saved too`
        : `${which} may have been saved`
  return `${earlier ? 'An earlier import' : 'Your last import'} stopped part way: ${how}.`
}

/** Where in the file those rows end, so that the rest can be imported without them. */
function where({ total, saved, savedLine, maybe, maybeLine, skipped }: ImportNote): string {
  const file = `of the file with ${rows(total)}`
  const unread = (lines: string): string =>
    skipped === 0
      ? ''
      : ` ${countOf(skipped)} of ${lines} could not be read and ${skipped === 1 ? 'was' : 'were'} not saved.`
  if (maybe === saved) {
    const lines = savedLine === 2 ? 'line 2' : `lines 2 to ${savedLine}`
    return `To import only the rest, delete ${lines} ${file} first.${unread('those lines')}`
  }
  const ends =
    saved === 0
      ? `${maybe === 1 ? 'It is at' : 'They end at'} line ${maybeLine} ${file}.`
      : `The first ${countOf(saved)} end at line ${savedLine} ${file}, the ${maybe - saved === 1 ? 'last one is' : `next ${countOf(maybe - saved)}`} at line ${maybeLine}.`
  return `${ends}${unread('the lines up to there')}`
}

const those = ({ maybe }: ImportNote): string => (maybe === 1 ? 'that row' : 'those rows')

function warning(note: ImportNote): string {
  const twice = note.saved > 0 ? 'will' : 'may'
  return `${stopped(note)} Look in Transactions before you import the file again, or ${those(note)} ${twice} be there twice. ${where(note)}`
}

/**
 * What the person is told of an import that stopped, when the page it ran in is no longer there to say it. With a file
 * `chosen` it is said of that one: one with none of the saved rows can be imported as it is (`safe`). Lines to delete
 * are named only of the file they are in, and not once another file has been imported, which may have had the rest.
 */
export function aboutNote(
  note: ImportNote,
  chosen: ParseExportResult | null,
): { words: string; safe: boolean } {
  if (note.earlier) {
    const words = `${stopped(note)} You have imported another file since. Look in Transactions before you import any more of the file with ${rows(note.total)}, or rows may be there twice.`
    return { words, safe: false }
  }
  if (!chosen || chosen.rows.length === 0) return { words: warning(note), safe: false }
  const reach = reachIn(note, chosen)
  if (!reach) {
    const any = note.maybe === 1 ? 'that row' : 'any of those rows'
    const words = `${stopped(note)} It is not clear whether the file you chose has ${any}. Look in Transactions before you import it, or ${those(note)} may be there twice.`
    return { words, safe: false }
  }
  if (reach.maybe === 0) {
    return {
      words: `${stopped(note)} The file you chose has none of those rows, so you can import it.`,
      safe: true,
    }
  }
  const { unread = 0 } = reach
  const of = noteOf(chosen, reach)
  return {
    words: warning({ ...of, saved: of.saved - unread, maybe: of.maybe - unread, skipped: of.skipped + unread }),
    safe: false,
  }
}
