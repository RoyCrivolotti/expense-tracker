import { useCallback, useRef, useState } from 'react'
import { MaybeSavedError } from '#src/data/addOnce.ts'
import { ApiError } from '#src/data/apiClient.ts'
import { PossibleDuplicateError, reloadRecommendations } from '#src/data/recommendationsApi.ts'
import { ALREADY_DECIDED } from '#src/domain/capture/alreadyDecided.ts'
import { UNDO_SHORTCUT } from '../components/toastShortcuts'
import { useToast } from '../hooks/useToast'
import type { Decide, ReviewCore } from './reviewContext'
import { usePendingAction, type PendingAction } from './usePendingAction'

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

/** Someone decided the payment before: this person, when their add was saved and its answer lost, or another device. */
const isDecided = (error: unknown) =>
  error instanceof ApiError && error.status === 409 && error.message === ALREADY_DECIDED

/**
 * Holds each decision for the undo window and keeps the payments it hides out of the list. A send that fails puts its
 * own payments back with the reason, and no other decision's. `done` is told once a payment has been decided on the
 * server. A send the server refused for an entry the payment may already be is not a failure: the payment comes back
 * with the question about the two, via `refused`.
 */
export function useReviewDecisions(
  done: (id: string) => void,
  refused: ReviewCore['refused'],
) {
  const { showToast, dismissToast } = useToast()
  const pending = usePendingAction()
  const { hidden, held, hide } = useHidden()
  const [failures, setFailures] = useState<ReadonlyMap<string, string>>(new Map())

  const decide = useCallback<Decide>(
    (id, message, failure, send, { putBack, also = [], touches = [], inTurn, after, answer, inDoubt } = {}) => {
      // A payment that stays may be decided while what was said about it is held.
      const key = answer?.stays ? `${id} stays` : id
      if (held.current.has(key)) return
      const ids = answer?.stays ? [] : [id, ...also]
      const release = () => {
        hide(ids, false)
        held.current.delete(key)
      }
      hide(ids, true)
      held.current.add(key)
      setFailures((was) => new Map([...was].filter(([k]) => k !== id && !ids.includes(k))))
      const heldAs = `review:${key}`
      const action: PendingAction = {
        touches: [id, ...also, ...touches],
        inTurn,
        after,
        over: () => dismissToast?.(heldAs),
        undo: () => {
          release()
          putBack?.()
        },
        commit: async () => {
          try {
            await send()
            for (const decided of ids) done(decided)
          } catch (e) {
            putBack?.()
            if (e instanceof PossibleDuplicateError) {
              refused(id, e)
              showToast('Not added yet \u00b7 you may have entered this already.', 'info')
            } else if (!answer && isDecided(e)) {
              for (const decided of ids) done(decided)
              reloadRecommendations()
              showToast(ALREADY_DECIDED, 'error')
            } else {
              const unsure = e instanceof MaybeSavedError ? inDoubt : undefined
              if (!answer) setFailures((was) => new Map(was).set(id, unsure ?? messageOf(e)))
              showToast(answer ? answer.failed(e) : (unsure ?? `Couldn't ${failure}. It is back in the list.`), 'error')
            }
          }
          release()
        },
      }
      pending.hold(action)
      const undo = { label: 'Undo', onAction: () => void pending.undo(action), shortcut: UNDO_SHORTCUT }
      showToast(message, 'success', undo, { heldAs })
    },
    [dismissToast, done, held, hide, refused, pending, showToast],
  )

  return { hidden, failures, decide, flush: pending.flush }
}
