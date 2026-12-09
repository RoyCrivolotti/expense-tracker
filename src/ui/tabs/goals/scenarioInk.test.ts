import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SCENARIO_COLORS } from '#src/engine/index.ts'
import { PLAN_BRAND, PLAN_INK, contrastRatio, drawnColor, drawnDraft, inkOn, scenarioInk } from './scenarioInk'

const LIGHT = '#eeeeec'
const DARK = '#181b20'

/** The two colours inside `light-dark(a, b)`, or the colour twice when it was left alone. */
function sides(ink: string): [string, string] {
  const m = /^light-dark\((#[0-9a-f]{6}), (#[0-9a-f]{6})\)$/i.exec(ink)
  return m ? [m[1]!, m[2]!] : [ink, ink]
}

describe('scenarioInk', () => {
  it.each([...SCENARIO_COLORS])('draws %s at 3:1 or better in both themes', (color) => {
    const [light, dark] = sides(scenarioInk(color))
    expect(contrastRatio(light, LIGHT)).toBeGreaterThanOrEqual(3)
    expect(contrastRatio(dark, DARK)).toBeGreaterThanOrEqual(3)
  })

  it('darkens the pale presets for the light theme and keeps the hue', () => {
    const [light] = sides(scenarioInk('#f59e0b'))
    expect(light).not.toBe('#f59e0b')
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(light.slice(i, i + 2), 16)) as [number, number, number]
    // Amber stays amber: red over green over blue.
    expect(r).toBeGreaterThan(g)
    expect(g).toBeGreaterThan(b)
  })

  it('leaves a colour that already has the contrast exactly as it was', () => {
    // Indigo is 3.9:1 on both cards.
    expect(scenarioInk('#6366f1')).toBe('#6366f1')
  })

  it('lightens a dark custom colour for the dark theme', () => {
    const [light, dark] = sides(scenarioInk('#1e293b'))
    expect(light).toBe('#1e293b')
    expect(contrastRatio(dark, DARK)).toBeGreaterThanOrEqual(3)
    expect(dark).not.toBe('#1e293b')
  })

  it('passes anything that is not a six digit hex through, since it cannot be measured', () => {
    expect(scenarioInk('rebeccapurple')).toBe('rebeccapurple')
    expect(scenarioInk('#abc')).toBe('#abc')
  })

  it('stops at black or white for a colour that cannot reach 3:1 on a ground', () => {
    // Mid grey has under 3:1 against both grounds one way, so the walk ends at an extreme, not forever.
    const [light, dark] = sides(scenarioInk('#808080'))
    expect(contrastRatio(light, LIGHT)).toBeGreaterThanOrEqual(3)
    expect(contrastRatio(dark, DARK)).toBeGreaterThanOrEqual(3)
  })
})

describe('inkOn', () => {
  it('is white on a dark colour and near-black on a light one', () => {
    expect(inkOn('#1d4ed8')).toBe('#ffffff')
    expect(inkOn('#f59e0b')).toBe('#000000')
  })

  it("reads on each theme's ink of a colour that has one for each", () => {
    expect(inkOn('light-dark(#0f766e, #84cc16)')).toBe('light-dark(#ffffff, #000000)')
  })

  it('is white for something that is not a hex colour', () => {
    expect(inkOn('var(--color-accent)')).toBe('#ffffff')
  })

  it('has at least 4.5:1 on every colour of the palette in both themes', () => {
    for (const color of SCENARIO_COLORS) {
      const ink = scenarioInk(color)
      const pair = /^light-dark\((#[0-9a-f]{6}), (#[0-9a-f]{6})\)$/.exec(ink)
      const grounds = pair ? [pair[1]!, pair[2]!] : [ink]
      const text = inkOn(ink)
      const texts = /^light-dark\((#[0-9a-f]{6}), (#[0-9a-f]{6})\)$/.exec(text)
      grounds.forEach((bg, i) => {
        const fg = texts ? texts[i === 0 ? 1 : 2]! : text
        expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(4.5)
      })
    }
  })
})

describe('the plan in the brand orange', () => {
  it("is the logo's orange as theme.css sets it for each theme", () => {
    const css = readFileSync(resolve(process.cwd(), 'src/ui/theme.css'), 'utf8')
    const brands = [...css.matchAll(/--exp-brand:\s*(#[0-9a-f]{6})/gi)].map((m) => m[1]!.toLowerCase())
    expect(new Set(brands)).toEqual(new Set([PLAN_BRAND.light, PLAN_BRAND.dark]))
  })

  it('draws at 3:1 or better on the chart card in both themes, with readable text on its pill', () => {
    const [light, dark] = sides(PLAN_INK)
    expect(contrastRatio(light, LIGHT)).toBeGreaterThanOrEqual(3)
    expect(contrastRatio(dark, DARK)).toBeGreaterThanOrEqual(3)
    // The dark theme's orange already clears 3:1 and is kept exactly; the light one is deepened.
    expect(dark).toBe(PLAN_BRAND.dark)
    expect(light).not.toBe(PLAN_BRAND.light)
    expect(inkOn(PLAN_INK)).toBe('light-dark(#000000, #000000)')
    // Already an ink, so drawing it again leaves it as it is.
    expect(scenarioInk(PLAN_INK)).toBe(PLAN_INK)
  })

  it('colours the current plan and leaves every other scenario its own colour', () => {
    expect(drawnColor({ color: '#6366f1', isActive: true })).toBe(PLAN_INK)
    expect(drawnColor({ color: '#6366f1', isActive: false })).toBe('#6366f1')
    expect(drawnColor({ color: '#6366f1' })).toBe('#6366f1')
  })

  it('colours the draft only while it is the current plan open for editing', () => {
    const draft = { name: 'Draft', color: '#10b981' }
    const scenarios = [
      { id: 1, isActive: true },
      { id: 2, isActive: false },
    ]
    expect(drawnDraft(draft, scenarios, 1)).toEqual({ name: 'Draft', color: PLAN_INK })
    expect(drawnDraft(draft, scenarios, 2)).toBe(draft)
    // A new scenario not yet saved is never the plan.
    expect(drawnDraft(draft, scenarios, null)).toBe(draft)
    expect(drawnDraft(draft, [], 1)).toBe(draft)
  })
})
