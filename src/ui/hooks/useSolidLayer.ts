import { useEffect, useRef, type RefObject } from 'react'
import { DOUBLE_TAP_MS, endDoubleTap } from '../capture/doubleTap'

const dropTap = (e: TouchEvent) => {
  // Once a finger is scrolling there is no tap to drop, and the browser refuses the call.
  if (e.cancelable) e.preventDefault()
}

/**
 * For the layer a sheet is drawn on: keeps the second tap of a double tap on Close from pressing the page under it.
 *
 * What is in the layer goes inert as the sheet leaves, so nothing there acts twice, and a browser gives a tap on
 * something inert to whatever is behind it. So the layer itself stays as it is, neither inert nor without pointer
 * events, and takes the tap until `Presence` removes it.
 *
 * A finger can also come down on the layer and lift when it has gone, and the browser then clicks what is under the
 * finger by that time. The touch still ends on the layer, which is where that click is called off. The listener is
 * left on for that: an overlay that has begun to leave never comes back, and it goes with the element.
 *
 * A slower second tap comes after the layer has gone, which with Reduce Motion is at once, so the tap that closed the
 * sheet is also handed to `endDoubleTap`. Only that tap: one made while the sheet leaves is somebody's first on the page.
 */
export function useSolidLayer<T extends HTMLElement>(leaving: boolean): RefObject<T | null> {
  const layer = useRef<T>(null)
  useEffect(() => {
    const el = layer.current
    if (!el) return
    if (leaving) {
      el.addEventListener('touchend', dropTap, { passive: false })
      return
    }
    let last: MouseEvent | null = null
    let at = 0
    const keep = (e: MouseEvent) => {
      last = e
      at = Date.now()
    }
    el.addEventListener('click', keep, true)
    return () => {
      el.removeEventListener('click', keep, true)
      const left = at + DOUBLE_TAP_MS - Date.now()
      if (last && left > 0) endDoubleTap(last, left)
    }
  }, [leaving])
  return layer
}
