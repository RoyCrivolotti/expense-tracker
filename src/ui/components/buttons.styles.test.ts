import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { remOf } from '#src/testing/styleDeclarations.ts'

/*
 * jsdom draws nothing, so these read the stylesheets. Two things about the shared buttons cannot be seen in a unit test
 * of a component: that the words on each kind can be read in both themes, and that no class which composes one of them
 * sets a property the shared class sets. The second matters because the shared file reaches the page as a file of its
 * own, before or after the one that composes it, so whichever came last would win.
 */

const UI = resolve(process.cwd(), 'src/ui')
const SHARED = 'components/buttons.module.css'

const read = (file: string): string => readFileSync(join(UI, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

function stylesheets(dir = UI): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return stylesheets(path)
    return entry.name.endsWith('.module.css') ? [relative(UI, path)] : []
  })
}

interface Rule {
  selectors: string[]
  declarations: Map<string, string>
}

/** Every rule of a stylesheet, those inside an at-rule included. */
function rules(css: string): Rule[] {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map((match) => ({
      selectors: (match[1] ?? '').split(',').map((selector) => selector.trim()),
      declarations: new Map(
        [...(match[2] ?? '').matchAll(/([\w-]+)\s*:\s*([^;]+);/g)].map((d) => [d[1] ?? '', (d[2] ?? '').trim()]),
      ),
    }))
    .filter((rule) => rule.declarations.size > 0)
}

const shared = rules(read(SHARED))

/** What a shared class sets, whatever the rule that sets it is grouped with. Custom properties are not counted. */
function sets(name: string): string[] {
  return shared
    .filter((rule) => rule.selectors.includes(`.${name}`))
    .flatMap((rule) => [...rule.declarations.keys()])
    .filter((property) => !property.startsWith('--'))
}

/** `border` is every `border-…` but the corners; `font`, `background` and `padding` are every longhand of theirs. */
function clashes(
  a: string,
  b: string,
): boolean {
  if (a === b) return true
  const [short, long] = a.length < b.length ? [a, b] : [b, a]
  return (
    ['border', 'font', 'background', 'padding'].includes(short) && long.startsWith(`${short}-`) && !/radius/.test(long)
  )
}

/** Every rule outside the shared file that composes one of its classes, and which. */
const composing = stylesheets()
  .filter((file) => file !== SHARED)
  .flatMap((file) =>
    rules(read(file)).flatMap((rule) => {
      const names = /^(.+?)\s+from\s+['"][^'"]*buttons\.module\.css['"]$/.exec(rule.declarations.get('composes') ?? '')
      return names ? [{ file, rule, names: (names[1] ?? '').split(/\s+/) }] : []
    }),
  )

describe('a class that composes a shared button', () => {
  it('is found, in the form and in the segmented control', () => {
    const files = new Set(composing.map(({ file }) => file))
    expect(files).toContain('components/TransactionForm.module.css')
    expect(files).toContain('components/SegmentedControl.module.css')
  })

  it('names classes the shared file has', () => {
    for (const { file, rule, names } of composing)
      for (const name of names) expect(sets(name), `${file} ${rule.selectors.join()} composes ${name}`).not.toEqual([])
  })

  it('sets nothing the shared class sets, so the order the two files load in cannot matter', () => {
    const faults = composing.flatMap(({ file, rule, names }) =>
      [...rule.declarations.keys()]
        .filter((property) => property !== 'composes' && !property.startsWith('--'))
        .filter((property) => names.some((name) => sets(name).some((set) => clashes(property, set))))
        .map((property) => `${file} ${rule.selectors.join()} sets ${property}`),
    )
    expect(faults).toEqual([])
  })

  it('gives its differences as values: `inherit` in a custom property unsets it, and the shared look comes back', () => {
    const faults = composing.flatMap(({ file, rule }) =>
      [...rule.declarations]
        .filter(([property, value]) => property.startsWith('--button-') && /^(inherit|initial|unset)$/.test(value))
        .map(([property, value]) => `${file} ${rule.selectors.join()} has ${property}: ${value}`),
    )
    expect(faults).toEqual([])
  })

  it('has no second rule of the same weight that sets it either', () => {
    const faults = composing.flatMap(({ file, rule, names }) => {
      const selector = rule.selectors[0] ?? ''
      return rules(read(file))
        .filter((other) => other !== rule && other.selectors.includes(selector))
        .flatMap((other) => [...other.declarations.keys()])
        .filter((property) => !property.startsWith('--'))
        .filter((property) => names.some((name) => sets(name).some((set) => clashes(property, set))))
        .map((property) => `${file} ${selector} also sets ${property}`)
    })
    expect(faults).toEqual([])
  })
})

type Rgb = [number, number, number]

/** The custom properties a theme block of theme.css declares. */
function tokens(selector: string): Map<string, string> {
  const css = read('theme.css')
  const body = css.slice(css.indexOf(`${selector} {`)).split('}')[0] ?? ''
  return new Map([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1] ?? '', (m[2] ?? '').trim()]))
}

function colour(
  value: string,
  theme: Map<string, string>,
): Rgb {
  const ref = /^var\((--[\w-]+)\)$/.exec(value)
  if (ref) return colour(theme.get(ref[1] ?? '') ?? '', theme)
  const mix = /^color-mix\(in srgb, (.+) (\d+)%, (.+)\)$/.exec(value)
  if (mix) return over(colour(mix[1] ?? '', theme), Number(mix[2]) / 100, colour(mix[3] ?? '', theme))
  if (value === 'black') return [0, 0, 0]
  const hex = /^#([\da-f]{6})$/i.exec(value)?.[1]
  if (!hex) throw new Error(`not a colour: ${value}`)
  const n = parseInt(hex, 16)
  return [n >> 16, (n >> 8) & 255, n & 255]
}

const over = (
  top: Rgb,
  share: number,
  under: Rgb,
): Rgb => top.map((c, i) => c * share + (under[i] ?? 0) * (1 - share)) as Rgb

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }) as Rgb
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(
  a: Rgb,
  b: Rgb,
): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

/** A kind's own background and text, as the shared file declares them, plain or in a state such as `:hover`. */
function kind(
  name: string,
  state = '',
): { background: string; color: string } {
  const on = state && `${state}:not(:disabled):not([aria-disabled='true'])`
  const own = shared.filter((rule) => rule.selectors.length === 1 && rule.selectors[0] === `.${name}${on}`)
  const value = (property: string) => own.map((rule) => rule.declarations.get(property)).find(Boolean) ?? ''
  return { background: value('background'), color: value('color') }
}

const KINDS = ['filled', 'tinted', 'tintedDanger', 'plain', 'quiet']
const STATES = [':hover', ':active']

describe('every shared button', () => {
  const declared = (
    selector: string,
    property: string,
  ) =>
    shared
      .filter((rule) => rule.selectors.includes(selector))
      .map((rule) => rule.declarations.get(property))
      .find(Boolean)

  it.each(KINDS)('has a focus ring clear of its edge when it is %s', (name) => {
    expect(declared(`.${name}:focus-visible`, 'outline')).toBe('2px solid var(--color-accent)')
    expect(declared(`.${name}:focus-visible`, 'outline-offset')).toBe('2px')
  })

  it.each(KINDS)('is faded and has no hand over it when it is %s and off', (name) => {
    expect(Number(declared(`.${name}:disabled`, 'opacity'))).toBeLessThan(0.75)
    expect(declared(`.${name}:disabled`, 'cursor')).toBe('default')
  })

  it.each(KINDS)('looks different under the mouse, and different again while pressed, when it is %s', (name) => {
    const rest = kind(name)
    const looks = ['', ...STATES].map((state) => {
      const now = kind(name, state)
      return `${now.background || rest.background} ${now.color || rest.color}`
    })
    expect(new Set(looks).size).toBe(3)
  })

  it('keeps its look under the mouse for a pointer that hovers, so a tap does not leave it on', () => {
    const outside = read(SHARED).replace(/@media \(hover: hover\) \{(?:[^{}]*\{[^{}]*\})*\s*\}/g, '')
    expect(read(SHARED)).toContain(':hover')
    expect(outside).not.toContain(':hover')
  })

  it('has no edge when it is plain, so a link beside a title is as tall as its words', () => {
    expect(declared('.plain', 'border-width')).toBe('0')
  })
})

/** What a button can sit on: the page, a card, a sheet and the recessed colour inside either. */
const GROUNDS = ['--exp-page', '--exp-card', '--exp-sheet', '--color-bg', '--color-surface', '--color-surface-muted']

/** A fill as it is drawn over a ground: a wash of a colour, a solid colour, or none. */
function drawn(
  fill: string,
  ground: string,
  theme: Map<string, string>,
): Rgb {
  const under = colour(`var(${ground})`, theme)
  if (fill === '' || fill === 'none' || fill === 'transparent') return under
  const wash = /^color-mix\(in srgb, (.+) (\d+)%, transparent\)$/.exec(fill)
  return wash ? over(colour(wash[1] ?? '', theme), Number(wash[2]) / 100, under) : colour(fill, theme)
}

describe.each([
  ['light', "html[data-exp-theme='light']"],
  ['dark', "html[data-exp-theme='dark']"],
])('in the %s theme', (_name, selector) => {
  const theme = tokens(selector)

  it.each(KINDS.flatMap((name) => ['', ...STATES].map((state) => [name, state] as const)))(
    'the words on a %s button%s read at 4.5:1 over every ground',
    (name, state) => {
      const rest = kind(name)
      const now = kind(name, state)
      const word = colour(now.color || rest.color, theme)
      for (const ground of GROUNDS)
        expect(contrast(word, drawn(now.background || rest.background, ground, theme)), ground).toBeGreaterThanOrEqual(
          4.5,
        )
    },
  )

  it('the answers to "Never recommend these" read at 4.5:1 on the tint the question has', () => {
    const ask = rules(read('capture/Review.module.css')).find((rule) => rule.selectors.includes('.bill.muteAsk'))
    const tint = colour(ask?.declarations.get('background') ?? '', theme)
    const under = new Map([
      ...theme,
      ['--ask', `#${tint.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`],
    ])
    for (const name of ['tinted', 'tintedDanger'])
      for (const state of ['', ...STATES]) {
        const [rest, now] = [kind(name), kind(name, state)]
        const fill = drawn(now.background || rest.background, '--ask', under)
        expect(contrast(colour(now.color || rest.color, under), fill), `${name}${state}`).toBeGreaterThanOrEqual(4.5)
      }
  })

  it("the words of a scenario's chip on a computer read at 4.5:1 at rest, under the mouse and in the editor", () => {
    const plan = rules(read('tabs/goals/desktop/planDesktop.module.css'))
    const value = (
      chosen: string,
      property: string,
    ) => plan.find((rule) => rule.selectors.includes(chosen))?.declarations.get(property) ?? ''
    const quiet = colour(value('.chip:hover .chipNote', 'color'), theme)
    expect(contrast(quiet, colour(value('.chip:hover', 'background'), theme))).toBeGreaterThanOrEqual(4.5)
    const muted = colour(value('.chipNote', 'color'), theme)
    expect(contrast(muted, colour(value('.chip', 'background'), theme))).toBeGreaterThanOrEqual(4.5)
    const words = colour('var(--color-text)', theme)
    expect(contrast(words, colour(value('.chipOn', 'background'), theme))).toBeGreaterThanOrEqual(4.5)
  })

  it('the words of a quiet slot that holds something read better than those of an empty one', () => {
    for (const ground of GROUNDS) {
      const fill = drawn(kind('quiet').background, ground, theme)
      const [held, empty] = ['quietSet', 'quiet'].map((name) => contrast(colour(kind(name).color, theme), fill))
      expect(held, ground).toBeGreaterThan((empty ?? 0) * 1.4)
    }
  })

  // A track sits in a sheet or a card, which set `--exp-ground` to this.
  const inSheet = new Map([...tokens(':root'), ...theme, ['--exp-ground', 'var(--color-bg)']])
  const track = colour(kind('track').background, inSheet)

  it('a raised option is another colour than its track, with a shadow, and its words read better than the rest', () => {
    const raised = colour(kind('raised').background, inSheet)
    expect(raised).not.toEqual(track)
    expect(shared.find((rule) => rule.selectors.includes('.raised'))?.declarations.get('box-shadow')).toBeTruthy()
    const word = colour('var(--color-text)', inSheet)
    expect(kind('raised').color).toBe('var(--option-ink, var(--color-text))')
    expect(contrast(word, raised)).toBeGreaterThan(contrast(colour(kind('option').color, inSheet), track) * 1.4)
  })

  it('the chosen type is marked by a bar that stands 3:1 from the track, and its word reads at 4.5:1', () => {
    const form = rules(read('components/TransactionForm.module.css'))
    const bar = form.find((rule) => rule.selectors.includes('.typeActive::before'))?.declarations
    expect(bar?.get('background')).toBe('currentColor')
    expect(bar?.get('height')).toBe('2px')
    const raised = colour(kind('raised').background, inSheet)
    for (const type of ['expense', 'income', 'investment', 'withdraw', 'refund']) {
      const rule = form.find((one) => one.selectors.includes(`.typeActive[data-type='${type}']`))
      const ink = colour(rule?.declarations.get('--option-ink') ?? '', inSheet)
      expect(contrast(ink, raised), type).toBeGreaterThanOrEqual(4.5)
      expect(contrast(ink, track), type).toBeGreaterThanOrEqual(3)
    }
  })
})

/** A length in px at the usual text size: `1.2rem`, `44px`, `0` or `calc(1.2rem - 1px)`. */
function px(length: string): number {
  const one = (text: string) => (text.endsWith('rem') ? parseFloat(text) * 16 : parseFloat(text))
  const sum = /^calc\((\S+) ([+-]) (\S+)\)$/.exec(length)
  return sum ? one(sum[1] ?? '') + (sum[2] === '-' ? -1 : 1) * one(sum[3] ?? '') : one(length)
}

const REACHES = /^min\(0px, calc\(50% - 22px\)\) 0$/

describe('a shared button under a finger', () => {
  it('has a shared tap area that reaches 22px each way from the middle', () => {
    const after = shared.find((rule) => rule.selectors.includes('.reach::after'))?.declarations
    expect(shared.find((rule) => rule.selectors.includes('.reach'))?.declarations.get('position')).toBe('relative')
    expect(after?.get('content')).toBe("''")
    expect(after?.get('position')).toBe('absolute')
    expect(after?.get('--reach')).toBe('min(0px, 100% - 44px)')
    // The two shares are what tapAreas.test.ts works out.
    expect(after?.get('top')).toContain('var(--reach) * var(--reach-above, 0.5)')
    expect(after?.get('bottom')).toContain('var(--reach) * (1 - var(--reach-above, 0.5))')
  })

  it.each(
    composing
      .filter(({ names }) => names.some((name) => KINDS.includes(name)))
      .map((one) => [`${one.rule.selectors.join()} in ${one.file}`, one] as const),
  )('is 44px to press: %s', (_what, { file, rule, names }) => {
    const { declarations, selectors } = rule
    const own = rules(read(file)).find((other) => other.selectors.includes(`${selectors[0]}::after`))?.declarations
    if (names.includes('reach') || REACHES.test(own?.get('inset') ?? '')) return
    // Its height as the browser works it out: two paddings, two edges and one line of the font, which is 1.2 of its size.
    const [padding] = (declarations.get('--button-padding') ?? '0.8rem').split(/ (?![^(]*\))/)
    const drawn = 2 * px(padding ?? '') + 2 + 1.2 * 16 * remOf(declarations.get('--button-font-size') ?? '1rem')
    const least = px(declarations.get('min-height') ?? declarations.get('height') ?? '0')
    // Half a pixel short is a full tap area for the browser check too (`fit/measure.mjs`).
    expect(Math.max(drawn, least)).toBeGreaterThanOrEqual(43.5)
  })
})

describe('a button that removes something', () => {
  it.each([
    ['.delete', 'components/TransactionForm.module.css'],
    ['.deleteBtn', 'definitions/definitions.module.css'],
    ['.deleteBtn', 'definitions/InstallmentPlansManager.module.css'],
    ['.delete', 'settings/DeleteAccount.module.css'],
  ])('is the red wash: %s in %s', (selector, file) => {
    const one = composing.find((each) => each.file === file && each.rule.selectors.includes(selector))
    expect(one?.names).toContain('tintedDanger')
  })
})

describe('the flag and labels chips', () => {
  const chip = (selector: string) =>
    rules(read('components/FlagField.module.css')).find((rule) => rule.selectors.includes(selector))?.declarations

  it('name what they hold in the text colour, where an empty one is quiet', () => {
    expect(chip('.triggerCompact')?.get('composes')).toMatch(/^quiet from/)
    expect(chip('.held')?.get('color')).toBe('var(--color-text)')
  })
})
