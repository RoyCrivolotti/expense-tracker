import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CATEGORY_HUE_COUNT } from './categoryColor'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const theme = read('src/ui/theme.css')
const disc = read('src/ui/components/CategoryDisc.module.css')

/** The custom properties of every rule whose selector is exactly `selector`, merged in order. */
function props(selector: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of theme.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1]?.replace(/\s+/g, ' ').trim() !== selector) continue
    for (const d of m[2]!.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[d[1]!] = d[2]!.trim()
  }
  return out
}

type Rgb = [number, number, number]
function rgb(hex: string): Rgb {
  const h = hex.replace('#', '')
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h
  expect(full).toMatch(/^[0-9a-f]{6}$/i)
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as Rgb
}
/** `color-mix(in srgb, a share%, b)`; with b transparent and then laid on a surface, the same sum. */
const mix = (
  a: Rgb,
  b: Rgb,
  share: number,
) => a.map((v, i) => v * share + b[i]! * (1 - share)) as Rgb
function luminance(c: Rgb) {
  const [r, g, b] = c.map((v) => {
    const s = v / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }) as Rgb
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(
  a: Rgb,
  b: Rgb,
) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

/** The two shares CategoryDisc.module.css mixes with, so a change there is measured here too. */
function discShares() {
  const tint = /background:\s*color-mix\(in srgb, var\(--disc\) (\d+)%, transparent\)/.exec(disc)
  const ink = /\bcolor:\s*color-mix\(in srgb, var\(--disc\) (\d+)%, var\(--color-text\)\)/.exec(disc)
  expect(tint && ink).toBeTruthy()
  return { tint: Number(tint![1]) / 100, ink: Number(ink![1]) / 100 }
}

const SLOTS = [...Array.from({ length: CATEGORY_HUE_COUNT }, (_, i) => String(i + 1)), 'none']

const THEMES = {
  light: { hues: props(":root, html[data-exp-theme='light']"), base: props("html[data-exp-theme='light']") },
  dark: { hues: props("html[data-exp-theme='dark']"), base: props("html[data-exp-theme='dark']") },
}

describe('category colours', () => {
  it('has a light and a dark value for every slot, and the dark theme reads the same whether chosen or from the system', () => {
    const system = props(":root:not([data-exp-theme='light'])")
    for (const slot of SLOTS) {
      const name = `--category-hue-${slot}`
      expect(THEMES.light.hues[name]).toBeDefined()
      expect(THEMES.dark.hues[name]).toBeDefined()
      expect(system[name]).toBe(THEMES.dark.hues[name])
    }
  })

  for (const [name, { hues, base }] of Object.entries(THEMES)) {
    // The page, the cards and the fields; and in light, white, which light cards are about to become.
    const surfaces = [base['--color-bg'], base['--color-surface'], base['--color-surface-muted']]
    if (name === 'light') surfaces.push('#ffffff')
    it(`gives every letter 4.5:1 against its own disc on every ${name} surface`, () => {
      const { tint, ink } = discShares()
      const text = rgb(base['--color-text']!)
      for (const slot of SLOTS) {
        const hue = rgb(hues[`--category-hue-${slot}`]!)
        for (const surface of surfaces) {
          const ratio = contrast(mix(hue, text, ink), mix(hue, rgb(surface!), tint))
          expect(ratio, `slot ${slot} on ${surface}`).toBeGreaterThanOrEqual(4.5)
        }
      }
    })
  }
})
