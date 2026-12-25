import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EXIT_MS, setMotionDisabledForTests } from '#src/ui/hooks/motion.ts'
import { ReadYearRows } from './ReadYearRows'
import styles from './ScenarioSeriesLegend.module.css'

afterEach(() => {
  setMotionDisabledForTests(true)
  vi.useRealTimers()
})

const rows = <ul aria-label="rows" />

describe('ReadYearRows', () => {
  it('says the hint until a year is read, then the year, its calendar name where the axis has one, and its rows', () => {
    const { rerender } = render(
      <ReadYearRows activeYear={null} calendarOrigin={null} hint="How to read" rows={rows} onClear={vi.fn()} />,
    )
    expect(screen.getByText('How to read')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'rows' })).not.toBeInTheDocument()
    rerender(
      <ReadYearRows activeYear={3} calendarOrigin="2026-07-01" hint="How to read" rows={rows} onClear={vi.fn()} />,
    )
    expect(screen.queryByText('How to read')).not.toBeInTheDocument()
    expect(screen.getByText('2029', { selector: 'p' })).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'rows' })).toBeInTheDocument()
  })

  it('lets go of the year with Clear, and leaves the way it came, inert, for its exit time', () => {
    setMotionDisabledForTests(false)
    vi.useFakeTimers()
    const onClear = vi.fn()
    const { rerender } = render(
      <ReadYearRows activeYear={4} calendarOrigin={null} hint="How to read" rows={rows} onClear={onClear} />,
    )
    screen.getByRole('button', { name: 'Clear Year 4' }).click()
    expect(onClear).toHaveBeenCalledOnce()
    rerender(<ReadYearRows activeYear={null} calendarOrigin={null} hint="How to read" rows={rows} onClear={onClear} />)
    // The year it read stays on the rows while they fade over the hint coming back.
    const leaving = screen.getByText('Year 4', { selector: 'p' }).closest(`.${styles.read}`)!
    expect(leaving).toHaveClass(styles.readLeaving!)
    expect(leaving).toHaveAttribute('inert')
    expect(screen.getByText('How to read')).toBeInTheDocument()
    act(() => {
      vi.advanceTimersByTime(EXIT_MS.fade)
    })
    expect(screen.queryByText('Year 4', { selector: 'p' })).not.toBeInTheDocument()
  })
})
