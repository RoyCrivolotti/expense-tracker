import { useEffect } from 'react'
import type { ToastAction } from './Toast'

/**
 * Runs the toast's button on its shortcut. Alt alone, on the key's position: with Ctrl or Meta
 * it is a browser's or a layout's key (AltGr is Ctrl and Alt on Windows). A toast that is already
 * leaving has been dismissed, so it no longer answers.
 */
export function useToastShortcut(
  action: ToastAction | undefined,
  answering: boolean,
  done?: () => void,
) {
  useEffect(() => {
    const shortcut = action?.shortcut
    if (!action || !shortcut || !answering) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.code !== shortcut.code ||
        !event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.repeat
      )
        return
      event.preventDefault()
      action.onAction()
      done?.()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [action, answering, done])
}
