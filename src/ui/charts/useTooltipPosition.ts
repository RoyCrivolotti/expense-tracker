import { useLayoutEffect, useState, type RefObject } from 'react'
import { clampTooltipLeft, clampTooltipTop, viewportBounds } from './tooltipPosition'

interface Position {
  left: number
  top: number
}

/** Fixed pixel position for the portaled tooltip `ref` is of, clamped to the viewport. */
export function useTooltipPosition(
  ref: RefObject<HTMLDivElement | null>,
  anchorX: number | null,
  anchorY: number | null,
  contentKey: string,
) {
  const [pos, setPos] = useState<Position | null>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el || anchorX == null || anchorY == null) {
      setPos(null)
      return
    }

    const update = () => {
      const node = ref.current
      if (!node || anchorX == null || anchorY == null) return
      const bounds = viewportBounds()
      const { width, height } = node.getBoundingClientRect()
      setPos({
        left: clampTooltipLeft(anchorX, width, bounds),
        top: clampTooltipTop(anchorY, height, bounds),
      })
    }

    update()
    const vv = window.visualViewport
    vv?.addEventListener('resize', update)
    vv?.addEventListener('scroll', update)
    window.addEventListener('resize', update)
    return () => {
      vv?.removeEventListener('resize', update)
      vv?.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [ref, anchorX, anchorY, contentKey])

  return pos
}
