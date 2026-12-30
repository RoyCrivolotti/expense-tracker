import { describe, expect, it } from 'vitest'
import { SCENARIO_COLORS } from '#src/engine/index.ts'
import {
  DARK_GROUND,
  PLAN_COLOR,
  contrastRatio,
  drawnDraft,
  inkOn,
  scenarioColor,
  scenarioInk,
  scenarioPreset,
} from './scenarioInk'

const LIGHT = '#ecece8'
// The dark theme's card, which themeTokens.test.ts holds to the theme: it moves with the page.
const DARK = DARK_GROUND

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
    const [light] = sides(scenarioInk('#10b981'))
    expect(light).not.toBe('#10b981')
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(light.slice(i, i + 2), 16)) as [number, number, number]
    // Emerald stays emerald: green over blue over red.
    expect(g).toBeGreaterThan(b)
    expect(b).toBeGreaterThan(r)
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

describe('the plan’s orange', () => {
  const a = { color: '#6366f1', isActive: true }
  const b = { color: '#f59e0b', isActive: false }

  it('is the plan’s, whatever colour it was saved with, and every other scenario keeps its own', () => {
    expect(scenarioInk(scenarioColor(a))).toBe('var(--exp-plan)')
    expect(scenarioColor(b)).toBe('#f59e0b')
  })

  it('moves with the plan, and the scenario that was the plan gets its own colour back', () => {
    expect(scenarioColor({ ...a, isActive: false })).toBe('#6366f1')
    expect(scenarioColor({ ...b, isActive: true })).toBe(PLAN_COLOR)
  })

  it('is kept by the plan’s own draft, and by no other draft', () => {
    expect(drawnDraft({ color: '#6366f1', name: 'A' }, a)).toEqual({ color: PLAN_COLOR, name: 'A' })
    const draft = { color: '#f59e0b' }
    expect(drawnDraft(draft, b)).toBe(draft)
    expect(drawnDraft(draft, null)).toBe(draft)
  })

  it('takes the place of amber and lime among the presets, which are drawn as two others', () => {
    expect(scenarioPreset('#F59E0B')).toBe('#a21caf')
    expect(scenarioPreset('#84cc16')).toBe('#4d7c0f')
    expect(new Set(SCENARIO_COLORS.map(scenarioPreset)).size).toBe(SCENARIO_COLORS.length)
    expect(scenarioPreset('#123456')).toBe('#123456')
  })

  it('has the dark ink on it, as the mark does', () => {
    expect(inkOn(PLAN_COLOR)).toBe('var(--exp-brand-ink)')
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
