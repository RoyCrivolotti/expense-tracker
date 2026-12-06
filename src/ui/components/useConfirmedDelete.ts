import { useRef, useState } from 'react'
import type { Transaction } from '#src/types.ts'
import { useToast } from '../hooks/useToast'

/**
 * Delete asks first, and runs once: the question leaves inert, and a second answer that still reaches here finds the
 * delete already running. The sheet closes once the server has deleted the row; if it could not, the sheet stays and
 * says why.
 */
export function useConfirmedDelete(
  editing: Transaction | null,
  onDelete: ((id: number) => Promise<void>) | undefined,
  onClose: () => void,
  onTrapPausedChange: ((paused: boolean) => void) | undefined,
) {
  const { showToast } = useToast()
  const [asking, setAsking] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const running = useRef(false)
  const ask = (next: boolean) => {
    setAsking(next)
    onTrapPausedChange?.(next)
  }
  const confirm = async () => {
    if (!editing || !onDelete || running.current) return
    running.current = true
    ask(false)
    setDeleting(true)
    try {
      await onDelete(editing.id)
      onClose()
    } catch (error) {
      running.current = false
      setDeleting(false)
      showToast(error instanceof Error ? error.message : 'Could not delete', 'error')
    }
  }
  return { asking, deleting, ask, confirm }
}
