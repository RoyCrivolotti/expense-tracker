import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { ToastContext, useToast, type ToastApi } from '../hooks/useToast'

/**
 * The toasts of the app while it is open for one person. The page shows them outside the gate, so one that names a payee
 * would stay up over the sign-in screen, or the next person's app. They go when the app does, and what it still has to say
 * after that (a request that fails late) is not shown. Only where `apart`: at the old address a page has one person.
 */
export function ToastsOf({ apart, children }: { apart: boolean; children: ReactNode }) {
  const page = useToast()
  const { showToast, clearToasts } = page
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
      if (apart) clearToasts?.()
    }
  }, [apart, clearToasts])
  const own = useMemo<ToastApi>(
    () => ({
      ...page,
      showToast: (...said) => {
        if (open.current || !apart) showToast(...said)
      },
    }),
    [page, apart, showToast],
  )
  return <ToastContext.Provider value={own}>{children}</ToastContext.Provider>
}
