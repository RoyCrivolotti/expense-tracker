import { MaybeSavedError } from '#src/data/addOnce.ts'
import { wasRefused } from '#src/data/apiClient.ts'
import { newRequestKey } from '#src/domain/data/requestKey.ts'

/**
 * Rows a request of an import carries, which the server saves in one batch: a statement a row and a few more, and all of
 * them or none.
 */
export const IMPORT_CHUNK = 100

/** An import that stopped with rows saved, or that may be: the first `imported` are, and the others are the caller's still. */
export class ImportStopped extends Error {
  /** How many rows are saved. */
  readonly imported: number
  /** The rows up to this one may be saved, by a request nothing said was refused. `imported` when there was none. */
  readonly maybe: number
  /** The key of the request that stopped it: sent again with the same rows, it saves none twice. */
  readonly key: string

  constructor(
    message: string,
    imported: number,
    maybe: number,
    key: string,
    options: ErrorOptions,
  ) {
    super(message, options)
    this.name = 'ImportStopped'
    this.imported = imported
    this.maybe = maybe
    this.key = key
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
  key: string,
): ImportStopped {
  const cause = error instanceof MaybeSavedError ? error.cause : error
  const reason = (cause instanceof Error ? cause.message : String(cause)).replace(/\.$/, '')
  const named = reason.replace(/\bRow (\d+)\b/g, (_, row: string) => `Row ${Number(row) + imported}`)
  const inDoubt = countOf(maybe - imported)
  const left = total - imported
  const done = imported === 0 ? '' : `Imported ${countOf(imported)} of ${countOf(total)} transactions. `
  const one = imported === 0 ? 'The transaction' : 'The last one'
  const doubt = `may or may not have been saved (${named}). Confirm again`
  const message =
    maybe === imported
      ? left === 1
        ? `${done}${one} was refused and not saved: ${named}. It is still here: fix the cause and confirm again.`
        : `${done}The next ${countOf(sent)} were refused and not saved: ${named}. The ${countOf(left)} left are still here: fix the cause and confirm again.`
      : left === 1
        ? `${done}${one} ${doubt}: it will not be added twice.`
        : imported === 0
          ? `The first ${inDoubt} of ${countOf(total)} transactions ${doubt}: they will not be added twice.`
          : `${done}The next ${inDoubt} ${doubt} for the ${countOf(left)} left: none will be added twice.`
  return new ImportStopped(message, imported, maybe, key, { cause: error })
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
 * is true if the page goes while one is on its way. Each request has a key, and one that goes on from a stop starts with
 * the key that stopped (`ImportStopped.key`), so rows that were saved without an answer are not saved again.
 */
export async function importInChunks<T>(
  rows: readonly T[],
  send: (
    chunk: T[],
    key: string,
  ) => Promise<void>,
  options: {
    size?: number
    from?: ImportReach & { key?: string | undefined }
    onReach?: (reach: ImportReach) => void
  } = {},
): Promise<void> {
  const size = options.size ?? IMPORT_CHUNK
  let { saved, maybe } = options.from ?? { saved: 0, maybe: 0 }
  let key = options.from?.key ?? newRequestKey()
  const reached = () => options.onReach?.({ saved, maybe })
  while (saved < rows.length) {
    const chunk = rows.slice(saved, saved + size)
    const before = maybe
    maybe = Math.max(maybe, saved + chunk.length)
    reached()
    try {
      await send(chunk, key)
    } catch (error) {
      if (wasRefused(error)) maybe = before
      reached()
      if (maybe === 0) throw error
      throw stoppedAt(error, saved, maybe, rows.length, chunk.length, key)
    }
    key = newRequestKey()
    saved += chunk.length
    reached()
  }
}
