import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * The type buttons look smaller than a finger: their tap area is grown to 44px by a rule of their own, and wrapped lines
 * of them are spaced so that two such areas never meet. jsdom draws nothing, so this reads the stylesheet and works out
 * the room at each text size the fit check walks.
 */

const css = readFileSync(resolve(process.cwd(), 'src/ui/components/TransactionForm.module.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
)

/** The declarations of the rule with exactly this selector. */
function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?:^|[{};\\s])${escaped}\\s*\\{([^{}]*)\\}`).exec(css)?.[1] ?? ''
}

/** A button's height at a root font size, as measured in Chromium and WebKit: 0.82rem text, 0.5rem padding, 1px border. */
const buttonHeight = (root: number): number => 1.984 * root + 2

/** The gap between wrapped lines, read from `gap: max(Arem, calc(Bpx - Crem)) …`. */
function rowGap(root: number): number {
  const match = /gap:\s*max\(([\d.]+)rem,\s*calc\(([\d.]+)px\s*-\s*([\d.]+)rem\)\)/.exec(rule('.types'))
  if (!match) return 0
  const [, floor, px, rem] = match.map(Number) as [number, number, number, number]
  return Math.max(floor * root, px - rem * root)
}

describe('the type buttons’ tap area', () => {
  it('is placed against the button itself', () => {
    expect(rule('.typeBtn')).toMatch(/position:\s*relative/)
  })

  it('reaches 22px above and below the middle while the button is shorter than 44px', () => {
    const after = rule('.typeBtn::after')
    expect(after).toMatch(/content:\s*''/)
    expect(after).toMatch(/position:\s*absolute/)
    expect(after).toMatch(/inset:\s*min\(0px,\s*calc\(50%\s*-\s*22px\)\)\s+0/)
  })

  it.each([16, 20, 24])('leaves room for two tap areas between wrapped lines with text at %ipx', (root) => {
    const reach = Math.max(0, 44 - buttonHeight(root))
    expect(rowGap(root)).toBeGreaterThanOrEqual(reach + 0.5)
  })

  it('keeps the gap the row had where the buttons are tall enough already', () => {
    expect(rowGap(20)).toBe(0.4 * 20)
    expect(rowGap(24)).toBe(0.4 * 24)
  })
})
