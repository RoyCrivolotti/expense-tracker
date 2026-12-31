import { useLayoutEffect, useRef, type RefObject } from 'react'

/**
 * Keeps `element` at least as tall as it last was, for as long as `held`: the title says "is hidden" in fewer words than
 * its usual sentence, and a line less would move the chip just tapped from under the finger. Let go when the window
 * changes size, since the height was for the old one.
 */
export function useHeldHeight(
  element: RefObject<HTMLElement | null>,
  held: boolean,
) {
  const last = useRef(0)
  // After every render: the words, and so the height, can change with any of them.
  useLayoutEffect(() => {
    if (!held && element.current) last.current = element.current.getBoundingClientRect().height
  })
  useLayoutEffect(() => {
    const el = element.current
    if (!held || !el || last.current === 0) return
    el.style.setProperty('min-height', `${last.current}px`)
    const letGo = () => el.style.removeProperty('min-height')
    window.addEventListener('resize', letGo)
    return () => {
      letGo()
      window.removeEventListener('resize', letGo)
    }
  }, [element, held])
}
