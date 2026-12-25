import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { installFakeMatchMedia } from '#src/testing/fakeMatchMedia.ts'
import { NetWorthMiniChart } from './NetWorthMiniChart'
import { makeScenario } from '#src/testing/factories.ts'
import type { NewGoalScenario } from '#src/data/dataSource.ts'
import { axisFit, dippingPlan } from '#src/testing/chartAxisFit.ts'

function draftOf(overrides: Parameters<typeof makeScenario>[0]): NewGoalScenario {
  const { id, isActive, ...draft } = makeScenario(overrides)
  void id
  void isActive
  return draft
}

describe('NetWorthMiniChart', () => {
  // The hook reads a media query, so the stub is put back to answering no, which is jsdom's own.
  afterEach(() => installFakeMatchMedia())

  it('is shorter on a short phone', () => {
    const { id, isActive, ...draft } = makeScenario({ horizonYears: 10 })
    void id
    void isActive
    installFakeMatchMedia((query) => query === '(max-device-height: 700px)')

    render(<NetWorthMiniChart draft={draft} />)

    const svg = screen.getByRole('img', { name: /^Projection of the scenario being edited/ })
    expect(svg.getAttribute('viewBox')).toBe('0 0 360 96')
  })

  it('draws the draft line and its band, and labels only the first and last year', () => {
    const { id, isActive, ...draft } = makeScenario({ horizonYears: 10, color: '#10b981' })
    void id
    void isActive
    const { container } = render(<NetWorthMiniChart draft={draft} />)

    const svg = screen.getByRole('img', { name: /^Projection of the scenario being edited/ })
    expect(svg.getAttribute('viewBox')).toBe('0 0 360 112')
    // One filled band and one line, nothing else: no legend, no milestone lines.
    expect(container.querySelectorAll('path').length).toBeGreaterThanOrEqual(2)
    expect(container.querySelector('[class*="legend"]')).toBeNull()
    const xLabels = [...container.querySelectorAll('text')]
      .map((t) => t.textContent)
      .filter((t) => t === '0' || t === '10')
    expect(xLabels).toEqual(['0', '10'])
  })

  it('asks for less room above its plot than a chart has by default, since it is pinned', () => {
    const { container } = render(<NetWorthMiniChart draft={draftOf({ horizonYears: 10 })} />)

    // The default is 16px; the top axis label is half a line high, and no more is wanted here.
    expect(container.querySelector('clipPath rect')!.getAttribute('y')).toBe('8')
  })

  describe('end value readout', () => {
    // No return and no contributions: the line stays at the 100k it starts at.
    const flat = { horizonYears: 10, expectedRealReturn: 0, monthlyContributionCents: 0 }

    it('names the last year and where the line ends, outside the accessibility tree', () => {
      render(<NetWorthMiniChart draft={draftOf(flat)} />)

      const readout = screen.getByText('Year 10 · 100k €')
      expect(readout).toHaveAttribute('aria-hidden', 'true')
    })

    it('follows the draft, so a slider can be judged without reading the axis', () => {
      const { rerender } = render(<NetWorthMiniChart draft={draftOf(flat)} />)
      expect(screen.getByText('Year 10 · 100k €')).toBeInTheDocument()

      rerender(<NetWorthMiniChart draft={draftOf({ ...flat, expectedRealReturn: 0.07, horizonYears: 20 })} />)

      expect(screen.queryByText('Year 10 · 100k €')).not.toBeInTheDocument()
      expect(screen.getByText(/^Year 20 · 3\d\dk €$/)).toBeInTheDocument()
    })

    it("puts the same figure in the chart's accessible name, with the euros it is in", () => {
      const { rerender } = render(<NetWorthMiniChart draft={draftOf({ ...flat, planStartDate: '2026-01-01' })} />)
      expect(
        screen.getByRole('img', {
          name: 'Projection of the scenario being edited, in 2026 euros, ending at 100k € in year 10',
        }),
      ).toBeInTheDocument()

      rerender(<NetWorthMiniChart draft={draftOf({ ...flat, expectedRealReturn: 0.07, horizonYears: 20 })} />)

      const name = screen.getByRole('img').getAttribute('aria-label')
      const readout = screen.getByText(/^Year 20 · /).textContent ?? ''
      expect(name).toBe(
        `Projection of the scenario being edited, in today's euros, ending at ${readout.slice('Year 20 · '.length)} in year 20`,
      )
    })

    it('does not change the chart height', () => {
      const { rerender } = render(<NetWorthMiniChart draft={draftOf(flat)} />)
      const viewBox = () => screen.getByRole('img').getAttribute('viewBox')
      expect(viewBox()).toBe('0 0 360 112')

      rerender(<NetWorthMiniChart draft={draftOf({ ...flat, expectedRealReturn: 0.12 })} />)

      expect(viewBox()).toBe('0 0 360 112')
    })

    it('sits top-left, and drops to the bottom-left when the line runs along the top', () => {
      const { rerender } = render(<NetWorthMiniChart draft={draftOf({ horizonYears: 30 })} />)
      expect(screen.getByText(/^Year 30/)).toHaveAttribute('data-side', 'top')

      rerender(
        <NetWorthMiniChart draft={draftOf({ horizonYears: 30, expectedRealReturn: 0, monthlyContributionCents: 0 })} />,
      )

      expect(screen.getByText(/^Year 30/)).toHaveAttribute('data-side', 'bottom')
    })
  })

  it('tops out at a labelled gridline, with the line at or under it, however far past a gridline it ends', () => {
    for (const startInvestedCents of [100_000_000, 123_456_789, 808_034_370]) {
      const { container, unmount } = render(
        <NetWorthMiniChart draft={draftOf({ horizonYears: 30, startInvestedCents })} />,
      )
      const grid = [...container.querySelectorAll('line[class*="gridLine"]')].map((l) => Number(l.getAttribute('y1')))
      const plotTop = Number(container.querySelector('clipPath rect')!.getAttribute('y'))
      const points = [...container.querySelectorAll('path[fill="none"]')]
        .filter((p) => !p.closest('[clip-path]'))
        .flatMap((p) =>
          [...(p.getAttribute('d') ?? '').matchAll(/[ML]\s*([-\d.]+)[ ,]([-\d.]+)/g)].map((m) => Number(m[2])),
        )
      expect(Math.min(...grid)).toBeCloseTo(plotTop, 0)
      expect(points.length).toBeGreaterThan(0)
      for (const y of points) expect(y).toBeGreaterThanOrEqual(Math.min(...grid) - 0.5)
      unmount()
    }
  })

  it.each([1, 2_000_000, 180_000_000, 400_000_000])(
    'runs under zero only as far as a plan %i cents under zero needs, with its labels clear',
    (dip) => {
      const { id, isActive, ...draft } = dippingPlan(dip, { horizonYears: 30 })
      void id
      void isActive
      const { container } = render(<NetWorthMiniChart draft={draft} />)
      const fit = axisFit(container.querySelector('svg[role="img"]') ?? container.querySelector('svg')!)
      expect(fit.empty).toBeLessThan(1 / 3)
      expect(fit.below).toBeLessThanOrEqual(0.5)
      expect(new Set(fit.labels).size).toBe(fit.labels.length)
      expect(fit.closest).toBeGreaterThanOrEqual(12)
    },
  )
})
