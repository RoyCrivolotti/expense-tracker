import { createContext, useContext, type ReactNode } from 'react'
import type { ToastAction, ToastTone } from '../components/Toast'

export interface ToastApi {
  /**
   * `action` adds a button to the toast, which then stays up longer to be read and pressed. A new line (`\n`) in a
   * message starts a new line.
   */
  showToast: (
    message: string,
    tone?: ToastTone,
    action?: ToastAction,
    options?: ToastOptions,
  ) => void
  /** Takes down the toast held under this name, and no other. */
  dismissToast?: (heldAs: string) => void
  /** Takes every toast down, held or not. */
  clearToasts?: () => void
}

export interface ToastOptions {
  /**
   * Keeps the toast up until `dismissToast` is called with this name, for a message that is only true for as long as
   * the caller says. A later toast joins it instead of taking its place, and a tap on its words leaves it up.
   */
  heldAs?: string
  /**
   * For a held toast that is about the app and not about what was just done: it is hidden while a sheet is open, where
   * the others sit over the sheet's foot, since it would stay there over whatever the sheet ends with.
   */
  underSheets?: boolean
  /** For a held toast: an icon before its words, as the offline banner has. */
  icon?: ReactNode
  /**
   * For a held toast: the custom property on the document that holds its height, and a small gap, while it is up, so
   * that the foot of the page and what floats above it leave it room. Measured, since its words wrap to more lines on a
   * narrow screen or with larger text.
   */
  roomAs?: `--${string}`
}

/** No-op default so components/hooks work outside a provider (tests, partial mounts). */
export const ToastContext = createContext<ToastApi>({ showToast: () => {} })

export function useToast(): ToastApi {
  return useContext(ToastContext)
}
