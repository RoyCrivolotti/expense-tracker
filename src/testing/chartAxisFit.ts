import { projectNetWorth, scenarioToParams } from '#src/engine/index.ts'
import chartStyles from '#src/ui/charts/charts.module.css'
import { makeScenario } from './factories'

/** Every y a path of `svg` draws through, lines and band alike, in the chart's own pixels. */
function drawnYs(svg: Element): number[] {
  return [...svg.querySelectorAll('path')].flatMap((p) =>
    [...(p.getAttribute('d') ?? '').matchAll(/[ML]\s*([-\d.]+)[ ,]([-\d.]+)/g)].map((m) => Number(m[2])),
  )
}

/**
 * How a drawn chart's axis fits what it shows. `empty` is the share of the plot left empty above the highest point and
 * under the lowest one below zero (the plot always shows zero); `below` is how far anything is drawn under the plot;
 * `labels` are the axis labels top to bottom, and `closest` the smallest gap between two of them, in px.
 */
export function axisFit(svg: Element): { empty: number; below: number; labels: string[]; closest: number } {
  const clip = svg.querySelector('clipPath rect')!
  const top = Number(clip.getAttribute('y'))
  const bottom = top + Number(clip.getAttribute('height'))
  const zero = Number(svg.querySelector(`line.${chartStyles.axisLine}`)!.getAttribute('y1'))
  const ys = drawnYs(svg)
  const inPlot = ys.filter((y) => y >= top - 0.5)
  const texts = [...svg.querySelectorAll(`text.${chartStyles.yLabel}`)].sort(
    (a, b) => Number(a.getAttribute('y')) - Number(b.getAttribute('y')),
  )
  const at = texts.map((t) => Number(t.getAttribute('y')))
  return {
    empty: (Math.min(...inPlot) - top + bottom - Math.max(zero, ...inPlot)) / (bottom - top),
    below: Math.max(0, ...ys.map((y) => y - bottom)),
    labels: texts.map((t) => t.textContent),
    closest: Math.min(Infinity, ...at.slice(1).map((y, i) => y - at[i]!)),
  }
}

/** A plan whose big cost in year 2 takes it `dip` cents under zero, beside whatever else a chart shows. */
export function dippingPlan(
  dip: number,
  overrides: Parameters<typeof makeScenario>[0] = {},
): ReturnType<typeof makeScenario> {
  const base = { planStartDate: '2026-01-01', startInvestedCents: 100_000_000, monthlyContributionCents: 50_000 }
  const held = projectNetWorth(scenarioToParams(makeScenario(base), 0.02))[2]!.investedCents
  return makeScenario({
    ...base,
    name: 'Dip',
    lifeEvents: [{ year: 2, amountCents: -(held + dip), label: 'Big cost' }],
    ...overrides,
  })
}
