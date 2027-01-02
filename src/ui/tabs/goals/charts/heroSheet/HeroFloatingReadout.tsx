import { useLayoutEffect, useRef, type RefObject } from 'react'
import { CloseIcon, GripIcon, ResizeCornerIcon } from '#src/ui/icons.tsx'
import { exitVars } from '#src/ui/hooks/motion.ts'
import { useExit } from '#src/ui/hooks/usePresence.ts'
import type { Placement, Turn } from '#src/ui/hooks/cardPlacement.ts'
import type { ScaleChoice } from '#src/ui/hooks/floatingCardLayout.ts'
import { useFloatingCard } from '#src/ui/hooks/useFloatingCard.ts'
import { ReadoutLegend } from './HeroReadoutParts'
import type { Readout } from './useReadout'
import styles from './HeroChartSheet.module.css'

/**
 * The readout as a card over the chart: taken by its grip and put anywhere in
 * the chart's box (or moved by the keys), made larger or smaller by its corner (what it says is
 * drawn at the scale that gives), and put back by its cross. It stays until it is put back, and shows
 * the year last pointed at.
 *
 * It is drawn small enough to be shown whole, except in a year with a purchase: what each home took is
 * too much to read at the size that would fit, so there it keeps its size and scrolls, the breakdown in
 * a column beside the rows where there is the width, and the corner has a strip of its own.
 *
 * It is sized and placed by `useFloatingCard` from outside, by its width, height and transform alone,
 * so the element that arrives and leaves is the one inside it: an animation on the one being placed
 * would overrule the placing.
 *
 * Inside the sheet's `Presence`, so it leaves in the time that holds it: still where it was, and
 * out of reach of a second tap.
 */
export function HeroFloatingReadout({
  stage,
  placement,
  choice,
  turn,
  readout,
  onDock,
  focusOnMount,
}: {
  stage: RefObject<HTMLElement | null>
  placement: RefObject<Placement>
  /** The scale asked for, kept by the sheet so that it outlives the card. */
  choice: RefObject<ScaleChoice>
  turn: Turn
  readout: Readout
  onDock: () => void
  /** Take the focus when it arrives, as when it has just been floated by a control that is gone. */
  focusOnMount: boolean
}) {
  const card = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  const view = useFromTheTop(readout.activeYear)
  const content = useRef<HTMLDivElement>(null)
  const grip = useRef<HTMLButtonElement>(null)
  const corner = useRef<HTMLButtonElement>(null)
  const { leaving, exitMs } = useExit()
  const scrolls = readout.breakdowns.length > 0
  useFloatingCard({ stage, card, bar, content, grip, corner, placement, choice, turn, frozen: leaving })
  useLayoutEffect(() => {
    if (focusOnMount) grip.current?.focus()
  }, [focusOnMount])

  return (
    <div ref={card} className={styles.floatPos} data-scrolls={scrolls ? '' : undefined} inert={leaving}>
      <div
        className={leaving ? `${styles.floatCard} ${styles.floatLeaving}` : styles.floatCard}
        style={exitVars(leaving, exitMs)}
        role="group"
        aria-label="Values for the year"
      >
        <div ref={bar} className={styles.floatBar}>
          <button
            ref={grip}
            type="button"
            className={styles.grip}
            aria-label="Move the values. Drag, or use the arrow keys."
          >
            <GripIcon aria-hidden="true" />
          </button>
          <button
            type="button"
            className={styles.dock}
            aria-label="Put the values back beside the chart"
            onClick={onDock}
          >
            <CloseIcon aria-hidden="true" />
          </button>
        </div>
        <div
          ref={view}
          className={styles.floatViewport}
          {...(scrolls ? { role: 'region', 'aria-label': 'Values and purchases', tabIndex: 0 } : {})}
        >
          <div ref={content} className={styles.floatContent}>
            <ReadoutLegend readout={readout} beside />
          </div>
        </div>
        <ResizeCorner corner={corner} />
      </div>
    </div>
  )
}

/** Each year is read from its first line, however far down the one before it was. */
function useFromTheTop(year: Readout['activeYear']) {
  const view = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (view.current) view.current.scrollTop = 0
  }, [year])
  return view
}

function ResizeCorner({ corner }: { corner: RefObject<HTMLButtonElement | null> }) {
  return (
    <button
      ref={corner}
      type="button"
      className={styles.corner}
      aria-label="Resize the values. Drag, or use the arrow keys."
    >
      <ResizeCornerIcon aria-hidden="true" />
    </button>
  )
}
