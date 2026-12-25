import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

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
    '--exp-page': '#090b0e',
    '--exp-page-line': '#2a2f38',
    '--exp-card': '#212327',
    '--exp-field': '#20242c',
    '--exp-field-on-card': '#292d35',
    '--color-accent': '#7fb2f0',
    '--color-accent-contrast': '#0f1115',
    '--exp-income': '#6fcf97',
    '--exp-expense': '#f28b82',
    '--exp-investment': '#c4b5fd',
    '--exp-success': '#6fcf97',
    '--exp-danger': '#f28b82',
    '--exp-warning': '#fbbf24',
    '--exp-income-text': '#6fcf97',
    '--exp-success-text': '#6fcf97',
    '--exp-danger-text': '#f28b82',
    '--exp-warning-text': '#fbbf24',
    '--exp-danger-contrast': '#0f1115',
    '--exp-fill-ink': '#0f1115',
    '--exp-budget-fine': '#589b75',
    '--exp-budget-near': '#a48125',
    '--exp-budget-over': '#b36c67',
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
  ...['--color-accent', '--exp-income', '--exp-expense', '--exp-investment', '--exp-success', '--exp-danger'].map(
    (fill): [string, string] => ['--exp-fill-ink', fill],
  ),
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

    if (name.startsWith('dark')) {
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
