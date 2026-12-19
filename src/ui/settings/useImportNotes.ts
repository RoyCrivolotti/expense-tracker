import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import {
  importEnded,
  isImporting,
  onImportNotes,
  parseImportNotes,
  readImportNotes,
  writeImportNotes,
  type ImportNote,
} from './importNote'

const NONE: ImportNote[] = []

/**
 * The notes kept under `key`: of the import that is `running`, in this tab or another, or of those that `stopped`, the
 * last one first. Neither while it is not known which.
 */
export function useImportNotes(key: string): {
  running: ImportNote | null
  stopped: ImportNote[]
  dismiss: (note: ImportNote) => void
} {
  const raw = useSyncExternalStore(
    onImportNotes,
    useCallback(() => readImportNotes(key), [key]),
  )
  const notes = useMemo(() => parseImportNotes(raw).reverse(), [raw])
  /** What was found for `of`. An import that runs goes on changing its note, so only that it stopped is of `of`. */
  const [found, setFound] = useState<{ of: string | null; running: boolean }>({ of: null, running: false })

  useEffect(() => {
    if (raw === null) return
    const left = new AbortController()
    const look = async (): Promise<void> => {
      const running = await isImporting(key)
      if (left.signal.aborted) return
      setFound({ of: raw, running })
      if (!running) return
      await importEnded(key, left.signal)
      if (!left.signal.aborted) setFound({ of: raw, running: false })
    }
    look().catch(() => undefined)
    return () => left.abort()
  }, [key, raw])

  return {
    running: (found.running && notes[0]) || null,
    stopped: !found.running && found.of === raw ? notes : NONE,
    dismiss: useCallback(
      (gone) => writeImportNotes(key, notes.filter((note) => note !== gone).reverse()),
      [key, notes],
    ),
  }
}
