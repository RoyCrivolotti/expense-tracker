import { useCallback, useRef, useState } from 'react'
import { PossibleDuplicateError, type PossibleMatch } from '#src/data/recommendationsApi.ts'
import { UNDO_SHORTCUT } from '../components/toastShortcuts'
import { useToast } from '../hooks/useToast'
import { UNDO_MS, usePendingAction } from './usePendingAction'

const messageOf = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong')

/** The payments a decision hides, as state for the list and as a set a press can read at once. */
function useHidden() {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set())
  // The same set as `hidden`, read at the moment of a press: a second press on a payment already held does nothing.
  const held = useRef<Set<string>>(new Set())
  const hide = useCallback((ids: readonly string[], on: boolean) => {
    const apply = (set: Set<string>) => {
      for (const id of ids) {
        if (on) set.add(id)
        else set.delete(id)
      }
      return set
    }
    apply(held.current)
    setHidden((was) => apply(new Set(was)))
  }, [])
  return { hidden, held, hide }
}

/**
 * Holds one decision at a time for the undo window and keeps the payments it hides out of the list. A send that fails
 * puts its payment back with the reason. `done` is told once a payment has been decided on the server. A send the server
 * refused for a typed row that looks the same is not a failure: the payment comes back with that row, via `matched`.
 * A decision may take other payments with it (`also`): they are hidden, sent and put back with it.
 */
export function useReviewDecisions(
  done: (id: string) => void,
  matched: (
    id: string,
    match: PossibleMatch,
  ) => void,
) {
  const { showToast, dismissToast } = useToast()
  const pending = usePendingAction()
  const { hidden, held, hide } = useHidden()
  const [failures, setFailures] = useState<ReadonlyMap<string, string>>(new Map())

  const decide = useCallback(
    (
      id: string,
      message: string,
      failure: string,
      send: () => Promise<unknown>,
      putBack?: () => void,
      also: readonly string[] = [],
    ) => {
      if (held.current.has(id)) return
      const ids = [id, ...also]
      hide(ids, true)
      setFailures((was) => new Map([...was].filter(([k]) => !ids.includes(k))))
      const toastKey = `review:${id}`
      pending.hold({
        undo: () => {
          hide(ids, false)
          putBack?.()
        },
        commit: async () => {
          // Sent now, so its Undo is gone, however it came to be sent (the timer, a newer decision, the form).
          dismissToast?.(toastKey)
          try {
            await send()
            for (const decided of ids) done(decided)
          } catch (e) {
            putBack?.()
            if (e instanceof PossibleDuplicateError) {
              matched(id, e.possibleMatch)
              if (!pending.isHeld())
                showToast('Not added yet \u00b7 you may have entered this already. Review it to see the entry.', 'info')
              hide(ids, false)
              return
            }
            setFailures((was) => new Map(was).set(id, messageOf(e)))
            // The row says why. A toast would replace the Undo of a newer decision that is still being held.
            if (!pending.isHeld()) showToast(`Couldn't ${failure}. It is back in the list.`, 'error')
          }
          hide(ids, false)
        },
      })
      const action = { label: 'Undo', onAction: () => void pending.undo(), shortcut: UNDO_SHORTCUT }
      showToast(message, 'success', action, { holdMs: UNDO_MS, key: toastKey, keepOnTap: true })
    },
    [dismissToast, done, held, hide, matched, pending, showToast],
  )

  return { hidden, failures, decide, flush: pending.flush }
}
