import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SCENARIO_COLORS } from '#src/engine/index.ts'
import { markInk } from './markInk'
import { DARK_GROUND, LIGHT_GROUND, scenarioInk } from './tabs/goals/scenarioInk'

const root = process.cwd()
const read = (path: string) => readFileSync(resolve(root, path), 'utf8')

/** The declarations of the block whose selector starts at `at`, the blocks nested in it left out. */
function declarations(
  css: string,
  at: number,
): Record<string, string> {
  const open = css.indexOf('{', at)
  let depth = 0
  let end = open
  for (; end < css.length; end++) {
    if (css[end] === '{') depth++
    if (css[end] === '}' && --depth === 0) break
  }
  const body = css.slice(open + 1, end).replace(/\/\*[\s\S]*?\*\//g, '')
  return Object.fromEntries([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]))
}

function block(
  css: string,
  selector: string,
): Record<string, string> {
  // The selector as it opens a block, so a mention of it in a comment is not taken for it.
  const at = css.indexOf(`${selector} {`)
  if (at < 0) throw new Error(`no ${selector}`)
  return declarations(css, at)
}

const DARK_MEDIA = '@media (prefers-color-scheme: dark)'
const folio = read('node_modules/folio-shell/src/theme/tokens.css')
const theme = read('src/ui/theme.css')
const folioRoot = block(folio, ':root')
const folioDark = block(folio.slice(folio.indexOf(DARK_MEDIA)), ':root')
const themeRoot = block(theme, ':root')
const themeDarkMedia = block(theme.slice(theme.indexOf(DARK_MEDIA)), ":root:not([data-exp-theme='light'])")
const themeLight = block(theme, "html[data-exp-theme='light']")
const themeDark = block(theme, "html[data-exp-theme='dark']")

/** The four ways a theme is chosen: by the system or by the toggle, light or dark. */
const themes = {
  'light by the system': { ...folioRoot, ...themeRoot },
  'light by the toggle': { ...folioRoot, ...themeRoot, ...themeLight },
  'dark by the system': { ...folioRoot, ...folioDark, ...themeRoot, ...themeDarkMedia },
  'dark by the toggle': { ...folioRoot, ...themeRoot, ...themeDark },
}
type Tokens = Record<string, string>

const NAMED: Record<string, string> = { black: '#000000', white: '#ffffff' }

function rgb(hex: string): [number, number, number] {
  const full = hex.length === 4 ? `#${[...hex.slice(1)].map((c) => c + c).join('')}` : hex
  return [1, 3, 5].map((i) => parseInt(full.slice(i, i + 2), 16)) as [number, number, number]
}

const hexOf = (channels: number[]) => `#${channels.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`

/** The colour a value draws: its var()s followed and its srgb color-mix()es worked out, as the browser does. */
function colour(
  value: string,
  tokens: Tokens,
): string {
  const v = value.trim()
  const ref = /^var\((--[\w-]+)\)$/.exec(v)
  if (ref) {
    const next = tokens[ref[1]!]
    if (next === undefined) throw new Error(`${ref[1]} is defined nowhere`)
    return colour(next, tokens)
  }
  const mix = /^color-mix\(in srgb,\s*(.+?)\s+(\d+)%,\s*(.+)\)$/.exec(v)
  if (mix) {
    const share = Number(mix[2]) / 100
    const a = rgb(colour(mix[1]!, tokens))
    const b = rgb(colour(mix[3]!, tokens))
    return hexOf(a.map((x, i) => x * share + b[i]! * (1 - share)))
  }
  if (NAMED[v]) return NAMED[v]
  if (/^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(v)) return hexOf(rgb(v.toLowerCase()))
  throw new Error(`cannot read ${v}`)
}

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(
  a: string,
  b: string,
): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

function draw(
  name: string,
  tokens: Tokens,
): string {
  return colour(`var(${name})`, tokens)
}

/** Each value was measured on every ground it sits on, in both themes, and the table in the change that set it
    says so; changing one is changing that table, so it is done here on purpose and not by accident. */
const MEASURED = {
  light: {
    '--exp-page': '#ecece8',
    '--exp-page-line': '#d7d7d1',
    '--exp-card': '#ffffff',
    '--exp-field': '#ffffff',
    '--exp-field-on-card': '#f7f7f5',
    '--color-accent': '#295c96',
    '--color-accent-contrast': '#ffffff',
    '--exp-income': '#196640',
    '--exp-expense': '#a82117',
    '--exp-investment': '#7c3aed',
    '--exp-success': '#196640',
    '--exp-danger': '#a82117',
    '--exp-warning': '#d97706',
    '--exp-plan': '#c76d17',
    '--exp-income-text': '#145233',
    '--exp-success-text': '#145233',
    '--exp-danger-text': '#861a12',
    '--exp-warning-text': '#824704',
    '--exp-danger-contrast': '#ffffff',
    '--exp-fill-ink': '#ffffff',
    '--exp-budget-fine': '#538c70',
    '--exp-budget-near': '#ba701b',
    '--exp-budget-over': '#b94d45',
  },
  dark: {
    '--exp-page': '#14171c',
    '--exp-page-line': '#31353f',
    '--exp-card': '#282a2f',
    '--exp-field': '#272b34',
    '--exp-field-on-card': '#30333c',
    '--color-accent': '#84b5f1',
    '--color-accent-contrast': '#0f1115',
    '--exp-income': '#6fcf97',
    '--exp-expense': '#f3958d',
    '--exp-investment': '#c4b5fd',
    '--exp-success': '#6fcf97',
    '--exp-danger': '#f3958d',
    '--exp-warning': '#fbbf24',
    '--exp-plan': '#fb9a3c',
    '--exp-income-text': '#6fcf97',
    '--exp-success-text': '#6fcf97',
    '--exp-danger-text': '#f3958d',
    '--exp-warning-text': '#fbbf24',
    '--exp-danger-contrast': '#0f1115',
    '--exp-fill-ink': '#0f1115',
    '--exp-budget-fine': '#5a9d78',
    '--exp-budget-near': '#a78328',
    '--exp-budget-over': '#b67571',
  },
}

/** Text colours, each on the page, a card and a field; the light theme's cards are to become white, so white too. */
const TEXT = ['--color-accent', '--exp-income', '--exp-expense', '--color-text-muted']
/** A word in a chip, on a wash of its own colour over a card, and the colour of that wash. */
const WORD_ON_WASH: [string, string][] = [
  ['--color-accent', '--color-accent'],
  ['--exp-success-text', '--exp-success'],
  ['--exp-danger-text', '--exp-danger'],
  ['--exp-warning-text', '--exp-warning'],
  ['--exp-income-text', '--exp-income'],
]
const GROUNDS = ['--exp-page', '--exp-card', '--color-bg', '--color-surface', '--color-surface-muted']
/** A budget's bar and the colour of the percentage beside it. */
const BUDGET_BAR: [string, string][] = [
  ['--exp-budget-fine', '--exp-success-text'],
  ['--exp-budget-near', '--exp-warning-text'],
  ['--exp-budget-over', '--exp-danger-text'],
]
/** Text on a solid fill of a colour: buttons, the chosen type in the form, the red count on the tab bar. */
const ON_FILL: [string, string][] = [
  ['--color-accent-contrast', '--color-accent'],
  ['--exp-danger-contrast', '--exp-danger'],
  ['--exp-brand-ink', '--exp-plan'],
  ...['--color-accent', '--exp-income', '--exp-expense', '--exp-investment', '--exp-success', '--exp-danger'].map(
    (fill): [string, string] => ['--exp-fill-ink', fill],
  ),
]

/** Where the quieter grey is the text on a see-through fill: the fill is drawn over a panel, the lightest it lies on. */
const QUIET_ON_A_WASH = [
  ['src/ui/components/primitives.module.css', '.neutral'],
  ['src/ui/tabs/goals/goals.module.css', '.reachedChip'],
] as const

/** A see-through fill as it is drawn over `ground`: a mix with transparent, or an rgba(). */
function over(
  fill: string,
  ground: string,
): string {
  const mixed = /^color-mix\(in srgb, (.+) (\d+)%, transparent\)$/.exec(fill)
  if (mixed) return `color-mix(in srgb, ${mixed[1]} ${mixed[2]}%, ${ground})`
  const rgba = /^rgba\((\d+), (\d+), (\d+), 0?\.(\d\d)\)$/.exec(fill)
  if (!rgba) throw new Error(`cannot read ${fill}`)
  return `color-mix(in srgb, ${hexOf([rgba[1], rgba[2], rgba[3]].map(Number))} ${Number(rgba[4])}%, ${ground})`
}

/** The half of a `light-dark(a, b)` a theme takes, and any other value as it is. */
function sideOf(
  value: string,
  theme: string,
): string {
  const pair = /^light-dark\((.+)\)$/s.exec(value.trim())?.[1]
  if (pair === undefined) return value
  let depth = 0
  const comma = [...pair].findIndex((c) => {
    if (c === '(') depth++
    if (c === ')') depth--
    return c === ',' && depth === 0
  })
  return (theme.startsWith('light') ? pair.slice(0, comma) : pair.slice(comma + 1)).trim()
}

const SPENDING = 'src/ui/analytics/spending/spending.module.css'
const CHANGE = 'src/ui/analytics/shared/shared.module.css'
const PLAN_DESKTOP = 'src/ui/tabs/goals/desktop/planDesktop.module.css'
const CASH = 'src/ui/analytics/cash/cash.module.css'
/** A small word or mark on a tint of its own, and the chosen row or chip under it, which has a tint too. */
const PILL_ON_A_CHOSEN_ROW: [word: string, pill: [string, string], row: [string, string]][] = [
  ['--exp-success-text', [CHANGE, '.chipGood'], [SPENDING, ".row[aria-expanded='true']"]],
  ['--exp-danger-text', [CHANGE, '.chipBad'], [SPENDING, ".row[aria-expanded='true']"]],
  ['--exp-success-text', [PLAN_DESKTOP, '.tabPlan'], [PLAN_DESKTOP, '.chipOn,\n.chipOn:hover']],
  ['--exp-warning-text', [PLAN_DESKTOP, '.tabEdited'], [PLAN_DESKTOP, '.chipOn,\n.chipOn:hover']],
  ['--exp-success-text', [CASH, '.dot_counted'], [CASH, ".dot[aria-pressed='true']"]],
  ['--exp-warning-text', [CASH, '.dot_drift'], [CASH, ".dot[aria-pressed='true']"]],
  ['--exp-refund', [CASH, '.dot_ready'], [CASH, ".dot[aria-pressed='true']"]],
]

describe("Keel's colours", () => {
  it('set for each theme every property the other sets, so neither borrows the other’s value or has none', () => {
    const names = (...blocks: Tokens[]) => new Set(blocks.flatMap((tokens) => Object.keys(tokens)))
    const lightBySystem = names(folioRoot, themeRoot)
    const darkBySystem = names(folioDark, themeDarkMedia)
    const darkByToggle = names(themeDark)
    const missing = (
      from: Set<string>,
      into: Set<string>,
    ) => [...from].filter((name) => !into.has(name)).sort()
    expect({
      'dark, not light': missing(names(folioDark, themeDarkMedia, themeDark), lightBySystem),
      'dark by the system, not by the toggle': missing(darkBySystem, darkByToggle),
      'dark by the toggle, not by the system': missing(darkByToggle, darkBySystem),
      'light by the toggle, not by the system': missing(names(themeLight), lightBySystem),
    }).toEqual({
      'dark, not light': [],
      'dark by the system, not by the toggle': [],
      'dark by the toggle, not by the system': [],
      'light by the toggle, not by the system': [],
    })
  })

  for (const [name, tokens] of Object.entries(themes)) {
    const measured = name.startsWith('light') ? MEASURED.light : MEASURED.dark

    it(`are the measured ones, ${name}`, () => {
      const drawn = Object.fromEntries(Object.keys(measured).map((token) => [token, draw(token, tokens)]))
      expect(drawn).toEqual(measured)
    })

    it(`read at 4.5:1 or better as text wherever they sit, ${name}`, () => {
      const grounds = GROUNDS.map((ground) => draw(ground, tokens))
      if (name.startsWith('light')) grounds.push('#ffffff')
      for (const text of [...TEXT, ...WORD_ON_WASH.map(([word]) => word)]) {
        for (const ground of grounds) {
          expect(contrast(draw(text, tokens), ground), `${text} on ${ground}`).toBeGreaterThanOrEqual(4.5)
        }
      }
      for (const [word, base] of WORD_ON_WASH) {
        const wash = colour(`color-mix(in srgb, var(${base}) 18%, var(--color-surface))`, tokens)
        expect(contrast(draw(word, tokens), wash), `${word} on a wash of ${base}`).toBeGreaterThanOrEqual(4.5)
      }
    })

    it(`tell a panel from the page by its tone, since its edge is see-through, ${name}`, () => {
      expect(tokens['--exp-panel-edge']).toBe('transparent')
      expect(contrast(draw('--exp-card', tokens), draw('--exp-page', tokens))).toBeGreaterThanOrEqual(1.12)
    })

    it(`read the answers to "Same payment?" on their own tint over its amber wash, ${name}`, () => {
      const wash = 'color-mix(in srgb, var(--exp-warning) 12%, var(--exp-sheet))'
      const button = colour(`color-mix(in srgb, var(--color-accent) 16%, ${wash})`, tokens)
      expect(contrast(draw('--color-accent', tokens), button)).toBeGreaterThanOrEqual(4.5)
    })

    it(`read quieter text at 4.5:1 or better on a grey pill and on a milestone reached, which lie on a panel, ${name}`, () => {
      for (const [file, selector] of QUIET_ON_A_WASH) {
        const wash = colour(over(background(file, selector), 'var(--exp-card)'), tokens)
        expect(contrast(draw('--color-text-muted', tokens), wash), selector).toBeGreaterThanOrEqual(4.5)
      }
    })

    it(`read a pill at 4.5:1 or better on a row or a chip that is chosen, whose tint is under it, ${name}`, () => {
      const laid = (
        [file, selector]: [string, string],
        ground: string,
      ) => {
        const fill = sideOf(background(file, selector), name)
          .replace('var(--exp-pill-ground)', tokens['--exp-pill-ground']!)
          .replace(/\s+/g, ' ')
        return colour(fill.endsWith('transparent)') ? over(fill, ground) : fill, tokens)
      }
      for (const [word, pill, row] of PILL_ON_A_CHOSEN_ROW) {
        for (const under of [draw('--exp-card', tokens), laid(row, 'var(--exp-card)')]) {
          expect(contrast(draw(word, tokens), laid(pill, under)), `${pill[1]} on ${under}`).toBeGreaterThanOrEqual(4.5)
        }
      }
    })

    it(`read the hint in an empty field at 4.5:1 or better, in one colour and not the browser's, ${name}`, () => {
      expect(theme).toMatch(/\n::placeholder \{\n {2}color: var\(--color-text-muted\);\n {2}opacity: 1;\n\}/)
      for (const ground of ['--exp-field', '--exp-field-on-card', '--exp-page', '--exp-card', '--exp-sheet']) {
        const hint = contrast(draw('--color-text-muted', tokens), draw(ground, tokens))
        expect(hint, ground).toBeGreaterThanOrEqual(4.5)
      }
    })

    if (name.startsWith('dark')) {
      // The light theme draws both in the colour as it was picked, which is too pale for some: a change of its own.
      it(`read a label's name at 4.5:1 or better, and see its mark and a flag's at 3:1, pointed at or not, ${name}`, () => {
        const chip = read('src/ui/components/LabelChip.module.css')
        const word = /\n {2}color: ([^;]+);/.exec(chip)![1]!
        const tint = background('src/ui/components/LabelChip.module.css', '.chip')
        const pointedAt = (
          ground: string,
          share: number,
        ) => colour(`color-mix(in srgb, var(--color-text) ${share}%, var(${ground}))`, tokens)
        for (const picked of SCENARIO_COLORS) {
          const ink = colour(sideOf(word, name).replaceAll('var(--label-color)', picked), tokens)
          const mark = colour(sideOf(markInk(picked), name), tokens)
          for (const row of [draw('--exp-card', tokens), pointedAt('--exp-card', 4)]) {
            const pill = colour(over(tint.replace('var(--label-color)', picked), row), tokens)
            expect(contrast(ink, pill), `${picked} on ${row}`).toBeGreaterThanOrEqual(4.5)
            expect(contrast(mark, row), `the mark in ${picked} on ${row}`).toBeGreaterThanOrEqual(3)
          }
          for (const row of [draw('--color-surface-muted', tokens), pointedAt('--color-surface-muted', 7)])
            expect(contrast(mark, row), `the mark in ${picked} on ${row}`).toBeGreaterThanOrEqual(3)
        }
      })

      it(`keep a dark panel 1.25 from the page, and a field and a line apart from the panel, ${name}`, () => {
        const card = draw('--exp-card', tokens)
        expect(Math.abs(contrast(card, draw('--exp-page', tokens)) - 1.25)).toBeLessThanOrEqual(0.02)
        expect(contrast(draw('--exp-field-on-card', tokens), card)).toBeGreaterThanOrEqual(1.12)
        expect(contrast(draw('--color-border', tokens), card)).toBeGreaterThanOrEqual(1.25)
      })
    }

    it(`keep a line on the page as clear as a line on a card was on the old one, ${name}`, () => {
      expect(contrast(draw('--exp-page-line', tokens), draw('--exp-page', tokens))).toBeGreaterThanOrEqual(1.2)
    })

    it(`draw a focus ring at 3:1 or better on the page and on a panel, ${name}`, () => {
      for (const ground of ['--exp-page', '--exp-card']) {
        expect(contrast(draw('--color-accent', tokens), draw(ground, tokens)), ground).toBeGreaterThanOrEqual(3)
      }
    })

    it(`draw a budget's bar at 3:1 or better on the card and the empty track, and under the text, ${name}`, () => {
      const card = draw('--exp-card', tokens)
      const track = draw('--exp-track', tokens)
      for (const [fill, text] of BUDGET_BAR) {
        const onCard = contrast(draw(fill, tokens), card)
        expect(onCard, `${fill} on a card`).toBeGreaterThanOrEqual(3)
        expect(contrast(draw(fill, tokens), track), `${fill} on the empty track`).toBeGreaterThanOrEqual(3)
        expect(onCard, `${fill} on a card`).toBeLessThanOrEqual(5)
        expect(onCard, `${fill} against ${text}`).toBeLessThan(contrast(draw(text, tokens), card) * 0.7)
      }
    })

    it(`put text on a solid fill that reads at 4.5:1 or better, ${name}`, () => {
      for (const [text, fill] of ON_FILL) {
        expect(contrast(draw(text, tokens), draw(fill, tokens)), `${text} on ${fill}`).toBeGreaterThanOrEqual(4.5)
      }
    })
  }
})

/** Machado, Oliveira and Fernandes (2009), severity 1, applied to linear light. */
const BLINDNESS = {
  'no red cones': [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
  'no green cones': [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881],
  'no blue cones': [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039],
}

/** The colour as seen with that blindness, in OKLab times 100, where a difference of about 2 is just seen. */
function seen(
  hex: string,
  matrix: readonly number[],
): number[] {
  const light = rgb(hex).map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4))
  const [r, g, b] = [0, 3, 6].map((row) => {
    const sum = light.reduce((total, v, i) => total + v * matrix[row + i]!, 0)
    return Math.min(1, Math.max(0, sum))
  }) as [number, number, number]
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    100 * (0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s),
    100 * (1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s),
    100 * (0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s),
  ]
}

function difference(
  a: string,
  b: string,
  matrix: readonly number[],
): number {
  const other = seen(b, matrix)
  return Math.hypot(...seen(a, matrix).map((v, i) => v - other[i]!))
}

/**
 * The closest two scenario colours came to each other before the plan had one of its own, in the same measure. The
 * orange has to beat that in each theme and for each kind. In light its nearest are the dark green at 2.0 with no red
 * cones and red at 2.7 with no green cones, both only just seen: an orange that is 3:1 on every ground cannot be much
 * further from both, so there the names beside the colours are what tells the lines apart.
 */
const CLOSEST_BEFORE = {
  light: { 'no red cones': 0.8, 'no green cones': 1.8, 'no blue cones': 1.7 },
  dark: { 'no red cones': 0.8, 'no green cones': 1.5, 'no blue cones': 3.4 },
}

/** The background a rule of a style sheet sets, so a change of it there is a change of the ground tested here. */
function background(
  path: string,
  selector: string,
): string {
  const css = read(path).replace(/\/\*[\s\S]*?\*\//g, '')
  // The selector can end the list of a rule it shares before it has one of its own.
  const value = css
    .split(`\n${selector} {`)
    .slice(1)
    .map((rest) => /background:\s*([^;]+);/.exec(rest.slice(0, rest.indexOf('}')))?.[1])
    .find(Boolean)
  if (!value) throw new Error(`${selector} sets no background in ${path}`)
  return value
}

/** What the plan's line, dot or swatch sits on. */
const PLAN_GROUNDS = {
  'a card': 'var(--exp-card)',
  'the page': 'var(--exp-page)',
  'the selected chip on a phone': background('src/ui/tabs/goals/goals.module.css', '.chipGroup.chipActive'),
  'the selected chip on a computer': background('src/ui/tabs/goals/desktop/planDesktop.module.css', '.chipOn:hover'),
}
const PLAN_GROUNDS_LIGHT = {
  ...PLAN_GROUNDS,
  'the ground the other scenario colours are lifted against': LIGHT_GROUND,
}

describe('the scenario colours on Goals', () => {
  for (const [name, tokens] of Object.entries(themes)) {
    const inLight = name.startsWith('light')
    const card = draw('--exp-card', tokens)

    it(`are each 3:1 or better as a line on a card, ${name}`, () => {
      for (const preset of SCENARIO_COLORS) {
        const [light, dark = light] = scenarioInk(preset).match(/#[0-9a-f]{6}/g) as [string, string?]
        expect(contrast(inLight ? light : dark, card), preset).toBeGreaterThanOrEqual(3)
      }
    })

    // The phone's chart is drawn on the page itself, with no card under it.
    it(`are each 3:1 or better as a line on the page, ${name}`, () => {
      const page = draw('--exp-page', tokens)
      for (const preset of SCENARIO_COLORS) {
        const [light, dark = light] = scenarioInk(preset).match(/#[0-9a-f]{6}/g) as [string, string?]
        expect(contrast(inLight ? light : dark, page), preset).toBeGreaterThanOrEqual(3)
      }
    })

    // A colour someone mixes is lifted against the ground too, so the ground may not be easier to be seen on than the card.
    it(`are lifted against a ground no easier than the card or the page, ${name}`, () => {
      const [ground, end] = inLight ? [LIGHT_GROUND, '#000000'] : [DARK_GROUND, '#ffffff']
      expect(contrast(ground, end)).toBeLessThanOrEqual(contrast(card, end))
      expect(contrast(ground, end)).toBeLessThanOrEqual(contrast(draw('--exp-page', tokens), end))
    })
  }
})

describe('a chart drawn on the page itself', () => {
  const edge = block(read('src/ui/charts/charts.module.css'), '.chartWrapEdge')

  for (const [name, tokens] of Object.entries(themes)) {
    const page = draw('--exp-page', tokens)

    it(`takes the page for its ground, ${name}`, () => {
      expect(colour(edge['--chart-ground']!, tokens)).toBe(page)
    })

    it(`draws its marks at 3:1 or better and its words at 4.5:1 or better, ${name}`, () => {
      expect(contrast(colour(edge['--chart-mark']!, tokens), page)).toBeGreaterThanOrEqual(3)
      expect(contrast(draw('--color-text-muted', tokens), page)).toBeGreaterThanOrEqual(4.5)
    })
  }
})

describe('the plan’s orange', () => {
  for (const [name, tokens] of Object.entries(themes)) {
    const plan = draw('--exp-plan', tokens)
    const inLight = name.startsWith('light')

    for (const [ground, value] of Object.entries(inLight ? PLAN_GROUNDS_LIGHT : PLAN_GROUNDS)) {
      it(`is 3:1 or better on ${ground}, ${name}`, () => {
        expect(contrast(plan, colour(value, tokens))).toBeGreaterThanOrEqual(3)
      })
    }

    it(`is further from every scenario colour than two of them were from each other, for the colour blind, ${name}`, () => {
      for (const preset of SCENARIO_COLORS) {
        const [light, dark = light] = scenarioInk(preset).match(/#[0-9a-f]{6}/g) as [string, string?]
        for (const kind of Object.keys(BLINDNESS) as (keyof typeof BLINDNESS)[]) {
          const apart = difference(plan, inLight ? light : dark, BLINDNESS[kind])
          expect(apart, `${preset}, ${kind}`).toBeGreaterThan(CLOSEST_BEFORE[inLight ? 'light' : 'dark'][kind])
        }
      }
    })
  }
})

function files(dir: string): string[] {
  return readdirSync(resolve(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? files(path) : [path]
  })
}

const sources = files('src').filter((f) => /\.(css|tsx?)$/.test(f) && !/\.test\.tsx?$/.test(f))
const uiSources = sources.filter((f) => f.startsWith(join('src', 'ui')))

describe('the style sheets', () => {
  /** What the rule for this selector alone, first in its paragraph, sets a property to; comments left out. */
  const sets = (
    file: string,
    selector: string,
    property: string,
  ) => {
    const css = read(file).replace(/\/\*[\s\S]*?\*\//g, '')
    const at = css.indexOf(`\n\n${selector} {`)
    const rule = css.slice(at, css.indexOf('}', at))
    return at < 0 ? undefined : new RegExp(`[\\s;{]${property}:\\s*([^;]+);`).exec(rule)?.[1]
  }

  it('paint the body the page’s colour, which iOS shows past the ends of the page when it bounces', () => {
    expect(sets('src/ui/theme.css', 'body', 'background')).toBe('var(--exp-page)')
    expect(sets('src/ui/theme.css', '.expRoot', 'background')).toBe('var(--exp-page)')
  })

  it('paint what a panel scrolls under the page’s colour, so the panel’s step from the page is its step from the bar', () => {
    const bars = [
      ['src/ui/nav/AppShell.module.css', '.header'],
      ['src/ui/nav/AppShell.module.css', '.bottomBar'],
      ['src/ui/tabs/tabs.module.css', '.batchBar'],
    ] as const
    for (const [file, selector] of bars) expect(sets(file, selector, 'background'), selector).toBe('var(--exp-page)')
  })

  it('put the page’s own line and ground back to a card’s wherever a field’s are, so controls on a card keep their look', () => {
    const scopes = uiSources
      .filter((f) => f.endsWith('.css') && f !== join('src', 'ui', 'theme.css'))
      .flatMap((f) =>
        [...read(f).matchAll(/\{[^{}]*--exp-field: var\(--exp-field-on-card\);[^{}]*\}/g)].map(([rule]) => ({
          f,
          rule,
        })),
      )
    expect(scopes.length).toBeGreaterThan(0)
    for (const { f, rule } of scopes) {
      expect(rule, f).toContain('--exp-ground: var(--color-bg);')
      expect(rule, f).toContain('--exp-line: var(--color-border);')
    }
  })

  it('fill a budget’s bar with the quieter colours and keep the text colours for its percentage', () => {
    const css = read('src/ui/components/BudgetBar.module.css')
    const rule = (name: string) => css.match(new RegExp(`\\.${name}\\s*\\{([^}]*)\\}`))?.[1]?.trim()
    expect(['under', 'warning', 'over', 'warningText', 'overText'].map(rule)).toEqual([
      'background: var(--exp-budget-fine);',
      'background: var(--exp-budget-near);',
      'background: var(--exp-budget-over);',
      'color: var(--exp-warning-text);',
      'color: var(--exp-danger-text);',
    ])
  })

  it('draw a day heading’s count in the muted grey at full strength, the 4.5:1 tested above, never faded under it', () => {
    const css = read('src/ui/components/TransactionList.module.css').replace(/\/\*[\s\S]*?\*\//g, '')
    const rule = css.match(/\.dayCount\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(rule).toMatch(/(^|[\s;])color:\s*var\(--color-text-muted\)/)
    expect(rule).not.toMatch(/opacity|color-mix/)
  })

  it('never set text in white by hand, which cannot be read on the dark theme’s light fills', () => {
    const white = uiSources
      .filter((f) => f.endsWith('.css'))
      .flatMap((f) =>
        read(f)
          .split('\n')
          .flatMap((line, i) => (/(^|[\s;{])color:\s*(#fff\b|#ffffff\b|white\b)/i.test(line) ? [`${f}:${i + 1}`] : [])),
      )
    expect(white).toEqual([])
  })

  it('use only custom properties that something defines, since an undefined one silently draws its fallback', () => {
    const defined = new Set<string>()
    for (const f of [...sources, 'node_modules/folio-shell/src/theme/tokens.css']) {
      const text = read(f)
      for (const m of text.matchAll(/(--[\w-]+)\s*:/g)) defined.add(m[1]!)
      // Set from script, by `style.setProperty('--x', …)`, `{ '--x': … }` or a name kept in a constant.
      if (!f.endsWith('.css')) for (const m of text.matchAll(/['"`](--[\w-]+)['"`]/g)) defined.add(m[1]!)
    }
    const missing = uiSources.flatMap((f) =>
      [...read(f).matchAll(/var\(\s*(--[\w-]+)(\$\{)?/g)]
        .filter((m) => {
          const name = m[1]!
          // `var(--category-hue-${n})`: some defined property starts with the written part.
          return m[2] ? ![...defined].some((d) => d.startsWith(name)) : !defined.has(name)
        })
        .map((m) => `${f}: ${m[1]}`),
    )
    expect(missing).toEqual([])
  })
})
