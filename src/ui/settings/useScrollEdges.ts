import { useEffect, useState, type RefObject } from 'react'

export interface Edges {
  /** Some of what scrolls is out of sight above. */
  above: boolean
  /** Some of it is out of sight below. */
  below: boolean
}

const NONE: Edges = { above: false, below: false }

/**
 * Which ends of a scrolling box hide something, kept in step as it scrolls and as it or what it holds changes size. A
 * box that scrolls shows it at the edge that hides something, so the person knows there is more.
 */
export function useScrollEdges(box: RefObject<HTMLElement | null>): Edges {
  const [edges, setEdges] = useState(NONE)
  useEffect(() => {
    const element = box.current
    if (!element) return
    const read = () => {
      const above = element.scrollTop > 1
      const below = element.scrollTop + element.clientHeight < element.scrollHeight - 1
      setEdges((was) => (was.above === above && was.below === below ? was : { above, below }))
    }
    read()
    element.addEventListener('scroll', read, { passive: true })
    const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(read) : null
    sizes?.observe(element)
    for (const child of element.children) sizes?.observe(child)
    return () => {
      element.removeEventListener('scroll', read)
      sizes?.disconnect()
    }
  }, [box])
  return edges
}
