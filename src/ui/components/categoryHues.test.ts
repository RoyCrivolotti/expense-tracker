import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CATEGORY_HUE_COUNT } from './categoryColor'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const theme = read('src/ui/theme.css')
const disc = read('src/ui/components/CategoryDisc.module.css')
const rows = read('src/ui/components/TransactionList.module.css')
const upcoming = read('src/ui/tabs/UpcomingGroup.module.css')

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

/** How much text colour a transaction row's hover mixes into what is under it. */
function hoverShare() {
  const hover = /\.row:hover\s*\{[^}]*background:\s*color-mix\(in srgb, var\(--color-text\) (\d+)%, transparent\)/.exec(
    rows,
  )
  expect(hover).toBeTruthy()
  return Number(hover![1]) / 100
}

/** An upcoming row's disc: how far it is faded, and how much of the hue its letter keeps in each theme. */
function fadedDisc() {
  const rule = /\.rowMain \.disc \{([^}]*)\}/.exec(upcoming)?.[1] ?? ''
  const shares = [...rule.matchAll(/var\(--disc\) (\d+)%, var\(--color-text\)/g)].map((m) => Number(m[1]) / 100)
  const opacity = Number(/opacity: ([\d.]+);/.exec(rule)?.[1])
  expect(shares).toHaveLength(2)
  return { opacity, light: shares[0]!, dark: shares[1]! }
}

/** A colour as one theme draws it: a hex, a `var()` read from that theme's own rule, or `color-mix(in srgb, a n%, b)`. */
function drawn(
  value: string,
  base: Record<string, string>,
): Rgb {
  const ref = /^var\((--[\w-]+)\)$/.exec(value.trim())
  if (ref) {
    expect(base[ref[1]!], ref[1]).toBeDefined()
    return drawn(base[ref[1]!]!, base)
  }
  const mixed = /^color-mix\(in srgb, (.+) (\d+)%, (.+)\)$/.exec(value.trim())
  if (mixed) return mix(drawn(mixed[1]!, base), drawn(mixed[3]!, base), Number(mixed[2]) / 100)
  return rgb(value.trim())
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

  it('keeps the letter of an upcoming row, whose disc is faded, at 4.5:1 in the dark theme, and as any other in light', () => {
    const { tint, ink } = discShares()
    const { opacity, light, dark } = fadedDisc()
    expect(light).toBe(ink)
    const { hues, base } = THEMES.dark
    const text = rgb(base['--color-text']!)
    for (const under of [rgb(base['--exp-page']!), drawn(base['--exp-card']!, base)]) {
      for (const surface of [under, mix(text, under, hoverShare())]) {
        for (const slot of SLOTS) {
          const hue = rgb(hues[`--category-hue-${slot}`]!)
          const letter = mix(mix(hue, text, dark), surface, opacity)
          const ground = mix(mix(hue, surface, tint), surface, opacity)
          expect(contrast(letter, ground), `slot ${slot}`).toBeGreaterThanOrEqual(4.5)
        }
      }
    }
  })

  for (const [name, { hues, base }] of Object.entries(THEMES)) {
    it(`gives every letter 4.5:1 against its own disc on every ${name} surface`, () => {
      const { tint, ink } = discShares()
      const text = rgb(base['--color-text']!)
      const page = rgb(base['--exp-page']!)
      const hover = hoverShare()
      // What a disc is drawn on: the page, the surfaces and fields, a Card as this theme's `--exp-card` draws it (white
      // in light, the page with a little text colour in it in dark), and a transaction row's hover on either.
      const card = drawn(base['--exp-card']!, base)
      const surfaces: Record<string, Rgb> = {
        page,
        surface: rgb(base['--color-surface']!),
        'surface-muted': rgb(base['--color-surface-muted']!),
        card,
        'row hover on the page': mix(text, page, hover),
        'row hover on a card': mix(text, card, hover),
      }
      for (const slot of SLOTS) {
        const hue = rgb(hues[`--category-hue-${slot}`]!)
        for (const [where, surface] of Object.entries(surfaces)) {
          const ratio = contrast(mix(hue, text, ink), mix(hue, surface, tint))
          expect(ratio, `slot ${slot} on ${where}`).toBeGreaterThanOrEqual(4.5)
        }
      }
    })
  }
})
