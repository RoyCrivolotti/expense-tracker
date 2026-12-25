import { Component, createRef, type ReactNode } from 'react'
import styles from './tabs.module.css'

export type SectionKey = 'figures' | 'statements' | 'budgets' | 'goals' | 'recent'

/** Each layout in the order it is read: the phone's single column, and the left column then the right on a computer. */
const ONE_COLUMN: readonly SectionKey[] = ['figures', 'statements', 'budgets', 'goals', 'recent']
const TWO_COLUMNS: readonly SectionKey[] = ['figures', 'budgets', 'statements', 'goals', 'recent']

interface Anchor {
  section: HTMLElement
  /** From the top of the screen. */
  top: number
}

interface Place {
  focus: HTMLElement | null
  anchor: Anchor | null
}

interface Props {
  columns: boolean
  sections: Record<SectionKey, ReactNode>
}

/** A section's place: its first child that draws a box, the same element in both layouts (the wrapper draws nothing
 *  in one column). */
function boxOf(section: HTMLElement): DOMRect | null {
  for (const el of section.children) {
    const box = el.getBoundingClientRect()
    if (box.height > 0) return box
  }
  return null
}

/** The section whose top is nearest the top of what can be read, just under the app's header: the one being read, in
 *  either column. */
function sectionInView(sections: HTMLElement): Anchor | null {
  const line = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0
  let best: Anchor | null = null
  for (const section of sections.querySelectorAll<HTMLElement>('[data-dash-section]')) {
    const box = boxOf(section)
    if (!box || box.bottom <= line) continue
    if (!best || Math.abs(box.top - line) < Math.abs(best.top - line)) best = { section, top: box.top }
  }
  return best
}

/**
 * The Dashboard's sections, as one set of siblings in both layouts, so crossing the switch never rebuilds them: an open
 * sheet, a date picked in it, a save in flight and the activity sort all carry over. Only the order changes, and on a
 * computer the box flows into two columns. Moving a section's node takes the focus out of it and the page's height
 * changes, so the focus and the section being read are put back. Only a class component is told what the page was like
 * just before an update (getSnapshotBeforeUpdate).
 */
export class DashboardSections extends Component<Props, unknown, Place | null> {
  private box = createRef<HTMLDivElement>()

  getSnapshotBeforeUpdate(prev: Props): Place | null {
    const box = this.box.current
    if (prev.columns === this.props.columns || !box) return null
    const active = document.activeElement
    return { focus: active instanceof HTMLElement && box.contains(active) ? active : null, anchor: sectionInView(box) }
  }

  componentDidUpdate(
    _prev: Props,
    _state: unknown,
    place: Place | null,
  ) {
    if (!place) return
    if (place.focus?.isConnected && document.activeElement !== place.focus) place.focus.focus({ preventScroll: true })
    const box = place.anchor ? boxOf(place.anchor.section) : null
    if (box && place.anchor) window.scrollBy(0, box.top - place.anchor.top)
  }

  render() {
    const { columns, sections } = this.props
    return (
      <div ref={this.box} className={columns ? styles.dashColumns : styles.dashSections}>
        {(columns ? TWO_COLUMNS : ONE_COLUMN).map((key) => (
          <div key={key} data-dash-section={key} className={styles.dashSection}>
            {sections[key]}
          </div>
        ))}
      </div>
    )
  }
}
