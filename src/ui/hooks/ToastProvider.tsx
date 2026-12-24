import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { NOT_SAVED, NOT_SAVED_UNSUBSCRIBED } from '#src/data/apiClient.ts'
import { ToastViewport, type ToastAction, type ToastItem, type ToastTone } from '../components/Toast'
import type { HeldToast } from '../components/HeldToasts'
import { ToastContext, type ToastOptions } from './useToast'
import { useFailureToast } from './useFailureToast'

// An error has to be read and acted on, not just noticed, so it stays up longer.
const TOAST_MS: Record<ToastTone, number> = { info: 2500, success: 2500, error: 6000, warning: 6000 }
// A button has to be found and pressed, which takes longer than reading.
const ACTION_TOAST_MS = 6000

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastItem | null>(null)
  const [held, setHeld] = useState<readonly HeldToast[]>([])
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clear = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }, [])

  const showToast = useCallback(
    (message: string, tone: ToastTone = 'info', action?: ToastAction, options?: ToastOptions) => {
      const heldAs = options?.heldAs
      if (heldAs !== undefined) {
        const underSheets = options?.underSheets === true
        const { icon, roomAs } = options ?? {}
        setHeld((was) => [
          ...was.filter((t) => t.heldAs !== heldAs),
          { heldAs, message, tone, action, underSheets, icon, roomAs },
        ])
        return
      }
      // The gate holds it up already, with the way to sign in again, and the subscription's line says the other.
      if (message === NOT_SAVED || message === NOT_SAVED_UNSUBSCRIBED) return
      clear()
      setToast({ id: Date.now(), message, tone, action })
      timer.current = setTimeout(
        () => setToast(null),
        action ? Math.max(ACTION_TOAST_MS, TOAST_MS[tone]) : TOAST_MS[tone],
      )
    },
    [clear],
  )

  const dismissToast = useCallback((heldAs: string) => setHeld((was) => was.filter((t) => t.heldAs !== heldAs)), [])

  const clearToasts = useCallback(() => {
    clear()
    setToast(null)
    setHeld([])
  }, [clear])

  useEffect(() => clear, [clear])
  useFailureToast(showToast)

  const api = useMemo(() => ({ showToast, dismissToast, clearToasts }), [showToast, dismissToast, clearToasts])

  return (
    <ToastContext.Provider value={api}>
      {children}
      <ToastViewport toast={toast} held={held} onDismiss={() => setToast(null)} />
    </ToastContext.Provider>
  )
}
