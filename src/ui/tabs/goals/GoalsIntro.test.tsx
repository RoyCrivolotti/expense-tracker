import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { buildExpenseModel } from '#src/ui/buildExpenseModel.ts'
import { installFakeMatchMedia } from '#src/testing/fakeMatchMedia.ts'
import { makeDataset } from '#src/testing/factories.ts'
import { GoalsTab } from './GoalsTab'
import { NARROW_MQ } from './useGoalsNarrow'

const INTRO = /when you could reach financial independence/
/** The hero card's line above its title, which names the chart. */
const CHART = /^Invested portfolio projection, in /
const GLOSSARY = 'What do these terms mean?'

/** Whether the first node comes before the second in the document. */
function before(
  a: Node,
  b: Node,
): boolean {
  return Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
}

describe('Plan intro placement', () => {
  afterEach(() => {
    installFakeMatchMedia().setMatching(() => false)
  })

  it('ends the page on a wide screen, under the chart, the inputs and the detail charts, and is rendered once', () => {
    installFakeMatchMedia().setMatching(() => false)
    render(<GoalsTab model={buildExpenseModel(makeDataset())} />)
    const intro = screen.getByText(INTRO)

    expect(screen.getAllByText(INTRO)).toHaveLength(1)
    expect(before(screen.getByText(CHART), intro)).toBe(true)
    expect(before(screen.getByLabelText('Monthly investing'), intro)).toBe(true)
    expect(before(screen.getByRole('heading', { name: 'Detailed charts' }), intro)).toBe(true)
    expect(before(intro, screen.getByText(GLOSSARY))).toBe(true)
  })

  it('follows the charts on a phone, so the chart is what Chart opens on, and is rendered once', () => {
    installFakeMatchMedia().setMatching((query) => query === NARROW_MQ)
    render(<GoalsTab model={buildExpenseModel(makeDataset())} />)

    expect(screen.getAllByText(INTRO)).toHaveLength(1)
    expect(before(screen.getByText(CHART), screen.getByText(INTRO))).toBe(true)
  })
})
