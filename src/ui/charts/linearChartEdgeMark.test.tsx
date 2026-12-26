import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { LinearChart } from './LinearChart'

/** The size a chart is drawn at where nothing is laid out, as in these tests. */
const WIDTH = 360

function markAt(
  key: 'Home' | 'End',
  edgeToEdge: boolean,
) {
  const { getByRole, container } = render(
    <LinearChart
      height={200}
      series={[{ id: 'a', color: 'red', values: [1, 2, 3] }]}
      xLabels={['0', '1', '2']}
      formatValue={String}
      ariaLabel="A plan"
      tooltip={() => ({ title: '', lines: [] })}
      edgeToEdge={edgeToEdge}
    />,
  )
  fireEvent.keyDown(getByRole('img', { name: 'A plan' }), { key })
  const line = container.querySelector('line[class*="crosshair"]')!
  const dot = container.querySelector('line[class*="crosshair"] ~ circle')!
  const [x, cx, r, ring] = [
    [line, 'x1'],
    [dot, 'cx'],
    [dot, 'r'],
    [dot, 'stroke-width'],
  ].map(([el, name]) => Number((el as Element).getAttribute(name as string)))
  return { x, cx: cx!, reach: r! + ring! / 2 }
}

describe('the mark of the picked place on a chart that runs to the borders', () => {
  it.each(['Home', 'End'] as const)('is whole at the end %s goes to', (key) => {
    const { x, cx, reach } = markAt(key, true)
    expect(x).toBe(cx)
    expect(cx - reach).toBeGreaterThanOrEqual(1)
    expect(cx + reach).toBeLessThanOrEqual(WIDTH - 1)
  })

  it('stays on the last place of a chart in a card, which has room beside its plot', () => {
    expect(markAt('End', false).cx).toBe(WIDTH - 16)
  })
})
