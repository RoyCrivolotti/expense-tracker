import type { CSSProperties } from 'react'
import type { Category } from '#src/domain/types.ts'
import { categoryColor } from './categoryColor'
import styles from './CategoryDisc.module.css'

interface CategoryDiscProps {
  /** The category, or nothing for a row that has none: grey, with "?". */
  category: Pick<Category, 'id' | 'name' | 'icon'> | null | undefined
  /** Diameter in rem, so the disc grows with the reader's text size. */
  size?: number
  className?: string | undefined
}

/**
 * A category's mark: its emoji, or the first letter of its name, on a tint of its colour. Hidden
 * from screen readers and never the only sign of the category, since its name is always beside it.
 */
/**
 * The first character as a reader sees it: a whole emoji, flag or accented letter, not half of one.
 * A browser without `Intl.Segmenter` (Firefox before 125) takes the first code point, which keeps a
 * simple emoji or letter whole and only splits a flag or a joined emoji.
 */
function firstCharacter(text: string): string {
  const trimmed = text.trim()
  if (!trimmed) return ''
  if (typeof Intl.Segmenter !== 'function') return Array.from(trimmed)[0] ?? ''
  const first = new Intl.Segmenter().segment(trimmed)[Symbol.iterator]().next().value
  return first?.segment ?? ''
}

export function CategoryDisc({ category, size = 2.25, className }: CategoryDiscProps) {
  const label = (category && (category.icon?.trim() || firstCharacter(category.name).toUpperCase())) || '?'
  const style = { '--disc': categoryColor(category), '--disc-size': `${size}rem` } as CSSProperties
  return (
    <span className={[styles.disc, className].filter(Boolean).join(' ')} style={style} aria-hidden>
      {label}
    </span>
  )
}
