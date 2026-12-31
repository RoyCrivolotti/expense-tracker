import { useCallback, useEffect, useRef, type RefObject } from 'react'
import { keepsReading } from './keepsReading'
import { useDismissOnOutsidePointer } from './useDismissOnOutsidePointer'

/**
 * When a chart lets go of the year pointed at: on a tap outside it and its card (while `active`), and through the
 * returned `onBlur` as the focus leaves it, unless either is on what is about that year (`KEEPS_READING`). Safari gives a
 * tapped button no focus, so its blur names nothing: where the pointer last came down says it instead.
 */
export function useLetGo(
  chart: RefObject<HTMLElement | null>,
  active: boolean,
  dismiss: () => void,
  card?: RefObject<HTMLElement | null>,
): (e: React.FocusEvent) => void {
  useDismissOnOutsidePointer(chart, active, dismiss, card)
  const pressed = useRef(false)
  useEffect(() => {
    const down = (e: PointerEvent) => {
      pressed.current = keepsReading(e.target)
    }
    const key = () => {
      pressed.current = false
    }
    document.addEventListener('pointerdown', down, true)
    document.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('pointerdown', down, true)
      document.removeEventListener('keydown', key, true)
    }
  }, [])
  return useCallback(
    (e) => {
      if (!pressed.current && !keepsReading(e.relatedTarget)) dismiss()
    },
    [dismiss],
  )
}
