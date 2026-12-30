import { useCallback, useEffect, useRef } from 'react'
import type { RefreshOutcome } from '../expenseModel'
import { useToast } from './useToast'

/**
 * Says how a refresh ended. Returns `reload` for one nobody asked for, after an add that may have been saved: it says
 * nothing, since there is one place for a message and the one about the add is in it.
 */
export function useRefreshToast(
  refreshing: boolean,
  refreshOutcome: RefreshOutcome,
  reload: () => void,
): () => void {
  const { showToast } = useToast()
  const quiet = useRef(false)
  useEffect(() => {
    if (refreshing || refreshOutcome == null) return
    if (quiet.current) quiet.current = false
    else if (refreshOutcome === 'ok') showToast('Updated', 'success')
    else showToast("Couldn't refresh", 'error')
  }, [refreshing, refreshOutcome, showToast])
  return useCallback(() => {
    quiet.current = true
    reload()
  }, [reload])
}
