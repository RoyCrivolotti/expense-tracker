/**
 * A scenario's colour as it is drawn. The stored colour is the user's pick, and half of the preset
 * palette (amber, lime, cyan, emerald) is under 3:1 against what the chart sits on in the light theme, the
 * floor for a graphical object, so a line in it is thin and pale. The ink is the same colour taken
 * toward black (light theme) or white (dark theme) just far enough to reach it, and one that
 * already does is left as it is.
 */

/**
 * What a line is lifted against, one ground for a card and the page so a line and its swatch are one colour: whichever
 * is harder to be seen on. In light that is the page (--exp-page), in dark the card (--exp-card).
 */
export const LIGHT_GROUND = '#ecece8'
export const DARK_GROUND = '#212327'
const MIN_CONTRAST = 3
const STEP = 0.04

const HEX = /^#([0-9a-f]{6})$/i

function channels(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function toHex([r, g, b]: [number, number, number]): string {
  return `#${[r, g, b].map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`
}

function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrastRatio(
  a: string,
  b: string,
): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

/** `hex` moved toward `target` in small steps until it has `MIN_CONTRAST` against `ground`. */
function toward(
  hex: string,
  target: [number, number, number],
  ground: string,
): string {
  const from = channels(hex)
  let mix = 0
  let out = hex
  while (contrastRatio(out, ground) < MIN_CONTRAST && mix < 1) {
    mix = Math.min(1, mix + STEP)
    out = toHex(from.map((c, i) => c + (target[i]! - c) * mix) as [number, number, number])
  }
  return out
}

/** What the plan is drawn in, on every chart, swatch and chip: Keel's orange, from the theme. */
export const PLAN_COLOR = 'var(--exp-plan)'

/**
 * Two presets are drawn as another colour, always, whether or not there is a plan: amber is the plan's orange to the
 * eye, and lime is to someone who does not see red or green. Flags and labels share the presets and keep both.
 */
const DRAWN_AS: Readonly<Record<string, string>> = { '#f59e0b': '#a21caf', '#84cc16': '#4d7c0f' }

/** A preset as a scenario shows it, for the colour picker; any other colour as it is. */
export function scenarioPreset(color: string): string {
  return DRAWN_AS[color.toLowerCase()] ?? color
}

/**
 * The colour a saved scenario goes by: orange while it is the plan, its own saved colour otherwise. It depends on
 * nothing else, so adding, hiding or choosing another scenario never recolours this one, and the scenario that stops
 * being the plan gets its own colour back.
 */
export function scenarioColor(scenario: { color: string; isActive: boolean }): string {
  return scenario.isActive ? PLAN_COLOR : scenario.color
}

/** The draft as it is drawn: edits to the plan are still the plan, so they keep its orange. For drawing only, never saved. */
export function drawnDraft<T extends { color: string }>(
  draft: T,
  loaded: { isActive: boolean } | null,
): T {
  return loaded?.isActive ? { ...draft, color: PLAN_COLOR } : draft
}

/** The ink for the light theme, the dark theme, and a `light-dark()` of the two (or the colour itself when they agree). */
export function scenarioInk(color: string): string {
  if (!HEX.test(color)) return color
  const shown = scenarioPreset(color)
  const light = toward(shown, [0, 0, 0], LIGHT_GROUND)
  const dark = toward(shown, [255, 255, 255], DARK_GROUND)
  return light === shown && dark === shown ? shown : `light-dark(${light}, ${dark})`
}

const LIGHT_DARK = /^light-dark\((#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)$/i
const ON_LIGHT = '#000000'
const ON_DARK = '#ffffff'

function readableOn(background: string): string {
  return contrastRatio(ON_DARK, background) >= contrastRatio(ON_LIGHT, background) ? ON_DARK : ON_LIGHT
}

/** The text colour that reads on a chip filled with `color` (an ink from `scenarioInk`), in either theme. */
export function inkOn(color: string): string {
  if (color === PLAN_COLOR) return 'var(--exp-brand-ink)'
  const pair = LIGHT_DARK.exec(color)
  if (pair) return `light-dark(${readableOn(pair[1]!)}, ${readableOn(pair[2]!)})`
  return HEX.test(color) ? readableOn(color) : ON_DARK
}
