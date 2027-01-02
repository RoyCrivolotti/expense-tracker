import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/** The declarations of one rule of charts.module.css, without comments. */
function rule(selector: string): string {
  const css = readFileSync(resolve(process.cwd(), 'src/ui/charts/charts.module.css'), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  )
  const found = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1]?.trim() === selector)
  expect(found).toHaveLength(1)
  return found[0]?.[2] ?? ''
}

describe('a chart tooltip row', () => {
  // jsdom lays nothing out, so the overlap itself is measured in Safari's engine by
  // scripts/verify-chart-tooltip-rows.mjs; this keeps the rule that prevents it.
  it('is centred, not baseline-aligned, so a name that wraps stays inside its row in WebKit', () => {
    const body = rule('.tooltipList li')

    expect(body).toMatch(/align-items:\s*center\s*;/)
    expect(body).not.toMatch(/baseline/)
  })

  it('breaks a name with no spaces anywhere, so it cannot run over its figure', () => {
    expect(rule('.tooltipLabel')).toMatch(/overflow-wrap:\s*anywhere\s*;/)
  })

  it('puts the year a line ended in under its figure rather than run out of the card', () => {
    expect(rule('.tooltipOneLine .tooltipNoted')).toMatch(/grid-template-columns:\s*minmax\(0, 1fr\) fit-content\(/)
    expect(rule('.tooltipOneLine .tooltipNoted .tooltipValue')).toMatch(/white-space:\s*normal\s*;/)
  })
})

describe('a docked tooltip', () => {
  it('is moved back over the chart by what its card has no room for, from either side', () => {
    expect(rule('.tooltipAbove')).toMatch(/bottom:\s*calc\(100% \+ min\(0px, var\(--dock-past, 0px\)\)\)\s*;/)
    expect(rule('.tooltipBelow')).toMatch(/var\(--dock-past, 0px\)/)
  })
})

describe('a chart tooltip over a control', () => {
  // No browser the checks run in draws the highlight, so only the rule can be tested.
  it('does not flash grey in Safari when it is tapped', () => {
    expect(rule('.tooltipSolid')).toMatch(/-webkit-tap-highlight-color:\s*transparent\s*;/)
  })
})

describe('a chart figure', () => {
  it('draws no box of its own inside the card that holds it', () => {
    const body = rule('.figure')

    expect(body).not.toMatch(/(^|[\s;])(background|border|padding)[\w-]*\s*:/)
  })
})
