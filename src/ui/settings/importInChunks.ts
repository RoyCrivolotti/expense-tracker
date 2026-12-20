import { wasRefused } from '#src/data/apiClient.ts'

/**
 * Rows a request of an import carries. A create runs six statements a row and four more a request, so a thousand rows in
 * one request is six thousand statements; a hundred is about six hundred, which D1 has been run at.
 */
export const IMPORT_CHUNK = 100

/** An import that stopped with rows saved, or that may be: the first `imported` are, and the others are the caller's still. */
export class ImportStopped extends Error {
  /** How many rows are saved. */
  readonly imported: number
  /** The rows up to this one may be saved, by a request nothing said was refused. `imported` when there was none. */
  readonly maybe: number

  constructor(
    message: string,
    imported: number,
    maybe: number,
    options: ErrorOptions,
  ) {
    super(message, options)
    this.name = 'ImportStopped'
    this.imported = imported
    this.maybe = maybe
  }
}

export const countOf = (n: number): string => n.toLocaleString('en-US')

/**
 * What the person is told when an import stops with rows saved. A row the server names is named by its place in the whole
 * import, not in the request, and whether the next rows may be saved depends on what answered: a refusal (a 4xx) wrote
 * nothing, anything else may have, and goes on being in doubt when the same rows are then refused.
 */
function stoppedAt(
  error: unknown,
  imported: number,
  maybe: number,
  total: number,
  sent: number,
): ImportStopped {
  const reason = (error instanceof Error ? error.message : String(error)).replace(/\.$/, '')
  const named = reason.replace(/\bRow (\d+)\b/g, (_, row: string) => `Row ${Number(row) + imported}`)
  const inDoubt = countOf(maybe - imported)
  const left = total - imported
  const done = imported === 0 ? '' : `Imported ${countOf(imported)} of ${countOf(total)} transactions. `
  const one = imported === 0 ? 'The transaction' : 'The last one'
  const doubt = `may or may not have been saved (${named}). Look in Transactions before you confirm again`
  const message =
    maybe === imported
      ? left === 1
        ? `${done}${one} was refused and not saved: ${named}. It is still here: fix the cause and confirm again.`
        : `${done}The next ${countOf(sent)} were refused and not saved: ${named}. The ${countOf(left)} left are still here: fix the cause and confirm again.`
      : left === 1
        ? `${done}${one} ${doubt}, or it may be there twice.`
        : imported === 0
          ? `The first ${inDoubt} of ${countOf(total)} transactions ${doubt}, or those ${inDoubt} may be there twice.`
          : `${done}The next ${inDoubt} ${doubt} for the ${countOf(left)} left, or those ${inDoubt} may be there twice.`
  return new ImportStopped(message, imported, maybe, { cause: error })
}

/** How far an import has got: the first `saved` rows are saved, and those up to `maybe` may be. */
export interface ImportReach {
  saved: number
  maybe: number
}

/**
 * `rows` in requests of at most `size`, one after the other, going on from where an earlier import of them stopped
 * (`from`). A refusal with no row saved and none in doubt is the error it was. Any other failure stops the import with an
 * {@link ImportStopped} that says how far it got. `onReach` is told before and after each request, so that what it keeps
 * is true if the page goes while one is on its way.
 */
export async function importInChunks<T>(
  rows: readonly T[],
  send: (chunk: T[]) => Promise<void>,
  options: { size?: number; from?: ImportReach; onReach?: (reach: ImportReach) => void } = {},
): Promise<void> {
  const size = options.size ?? IMPORT_CHUNK
  let { saved, maybe } = options.from ?? { saved: 0, maybe: 0 }
  const reached = () => options.onReach?.({ saved, maybe })
  while (saved < rows.length) {
    const chunk = rows.slice(saved, saved + size)
    const before = maybe
    maybe = Math.max(maybe, saved + chunk.length)
    reached()
    try {
      await send(chunk)
    } catch (error) {
      if (wasRefused(error)) maybe = before
      reached()
      if (maybe === 0) throw error
      throw stoppedAt(error, saved, maybe, rows.length, chunk.length)
    }
    saved += chunk.length
    reached()
  }
}
