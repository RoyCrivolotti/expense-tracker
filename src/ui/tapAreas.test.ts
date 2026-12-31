import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * A control drawn smaller than a finger takes the rest of its 44px unseen, and no more than half the way to a neighbour,
 * so that no area takes a tap that is nearer to the other. The fit check measures the first of these in a browser; this works out
 * the second from the style sheets, where a gap and the area that reaches into it are written apart.
 */

const sheet = (file: string): string =>
  readFileSync(resolve(process.cwd(), 'src/ui', file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

/** What the rule with exactly this selector declares for a property. */
function declared(
  css: string,
  selector: string,
  property: string,
): string {
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const body = new RegExp(`(?:^|\\})\\s*${escape(selector)}\\s*\\{([^{}]*)\\}`).exec(css)?.[1]
  const value = new RegExp(`(?:^|[;\\s])${escape(property)}:([^;]*);`).exec(body ?? '')?.[1]
  if (value === undefined) throw new Error(`${selector} declares no ${property}`)
  return value.trim()
}

interface At {
  /** The height of the control's box, which a percentage of `top` and `bottom` is of. */
  height?: number
  /** The text size and the screen's width, in px. */
  root: number
  width: number
}

/** A length in px, as a browser works it out from `calc`, `min`, `max`, `clamp` and custom properties. */
function px(
  value: string,
  { height = 0, root, width }: At,
  custom: Record<string, string> = {},
): number {
  let text = value
  while (/var\(/.test(text)) {
    text = text.replace(/var\((--[\w-]+)(?:,\s*([^()]*))?\)/g, (_all, name: string, fallback?: string) => {
      const found = custom[name] ?? fallback
      if (found === undefined) throw new Error(`${name} is not set`)
      return `(${found})`
    })
  }
  const inPx = text
    .replace(/([\d.]+)rem/g, (_all, n: string) => String(Number(n) * root))
    .replace(/([\d.]+)vw/g, (_all, n: string) => String((Number(n) * width) / 100))
    .replace(/([\d.]+)vh/g, (_all, n: string) => String(Number(n) * 8))
    .replace(/([\d.]+)%/g, (_all, n: string) => String((Number(n) * height) / 100))
    .replace(/([\d.]+)px/g, '$1')
    .replace(/\bcalc\(/g, '(')
    .replace(/\b(min|max|clamp)\(/g, '$1(')
  const clamp = (
    least: number,
    ideal: number,
    most: number,
  ) => Math.max(least, Math.min(ideal, most))
  // eslint-disable-next-line @typescript-eslint/no-implied-eval, @typescript-eslint/no-unsafe-call
  return new Function('min', 'max', 'clamp', `return ${inPx}`)(Math.min, Math.max, clamp) as number
}

const buttons = sheet('components/buttons.module.css')
const segments = sheet('components/SegmentedControl.module.css')
const swatches = sheet('components/ColorSwatchPicker.module.css')
const progress = sheet('tabs/goals/progress.module.css')
const report = sheet('tabs/ExpenseReportView.module.css')
const list = sheet('components/TransactionList.module.css')
const legend = sheet('charts/LiveLegend.module.css')
const push = sheet('settings/PushSetting.module.css')
const batch = sheet('components/BatchTransactionForm.module.css')

const REACH = '.reach::after,\n.labelReach::after'
const SEGMENT = '.group:not(.groupBar, .groupScroll, .groupCard) .seg::before'
const SWATCH = '.colorSwatch::after'
const PHONES = [320, 375, 393, 430].flatMap((width) => [16, 20, 24].map((root) => ({ width, root })))

/** How far an area reaches past a control's box above and below it. */
function reach(
  css: string,
  selector: string,
  at: At,
  custom: Record<string, string> = {},
): { above: number; below: number } {
  const known: Record<string, string> = { '--reach': declared(css, selector, '--reach'), ...custom }
  if (selector === REACH) known['--most'] = declared(css, selector, '--most')
  return {
    above: -px(declared(css, selector, 'top'), at, known),
    below: -px(declared(css, selector, 'bottom'), at, known),
  }
}

describe('the tap area of a control drawn smaller than a finger', () => {
  it.each([
    ['a button', buttons, REACH],
    ['an option of a pill', segments, SEGMENT],
  ])('makes %s 44px high, half of the rest on each side', (_what, css, selector) => {
    expect(reach(css, selector, { height: 24, root: 16, width: 393 })).toEqual({ above: 10, below: 10 })
  })

  it('adds nothing to a control that is tall enough', () => {
    const { above, below } = reach(buttons, REACH, { height: 48, root: 24, width: 393 })
    expect(Math.abs(above) + Math.abs(below)).toBe(0)
  })

  it('is still 44px where a neighbour on one side is nearer', () => {
    const { above, below } = reach(buttons, REACH, { height: 24, root: 16, width: 393 }, { '--reach-above': '0.8' })
    expect(above).toBeCloseTo(16)
    expect(below).toBeCloseTo(4)
  })
})

describe('two tap areas one over the other never meet', () => {
  it.each(PHONES)('where the options of a chart’s pill wrap: $width px, text at $root px', (at) => {
    const most = declared(progress, ".chartHeaderRow [role='radiogroup']", '--reach-most')
    const { above, below } = reach(segments, SEGMENT, { ...at, height: 1.4583 * at.root }, { '--reach-most': most })
    // Seven options are 17.5rem wide, in a card that leaves them 2.4rem less than the screen.
    const wraps = 17.5 * at.root > at.width - 2.4 * at.root
    if (wraps) expect(above + below).toBeLessThanOrEqual(px(declared(segments, '.group', 'gap'), at) + 0.01)
    if (at.root === 16) expect(wraps).toBe(false)
  })

  it.each(PHONES)('where the colours wrap: $width px, text at $root px', (at) => {
    const most = declared(swatches, SWATCH, '--reach-most')
    // The box a percentage is of is inside the 2px border, which the area covers first.
    const { above, below } = reach(
      swatches,
      SWATCH,
      { ...at, height: 1.25 * at.root - 4 },
      { '--reach-most': most, '--swatch-gap': '0.3rem' },
    )
    // Nine colours and their gaps, in a sheet that leaves them 5.45rem less than the screen.
    const wraps = 13.65 * at.root > at.width - 5.45 * at.root
    if (wraps) expect(above + below - 4).toBeLessThanOrEqual(0.3 * at.root + 0.01)
    else expect(above + below + 1.25 * at.root - 4).toBeCloseTo(44)
    if (at.root === 16) expect(wraps).toBe(false)
  })

  it('where the report’s two switches are under each other', () => {
    const at = { height: 23.3, root: 16, width: 320 }
    const share = (selector: string) => ({ '--reach-above': declared(report, selector, '--reach-above') })
    const first = reach(segments, SEGMENT, at, share('.reportControls > :first-child'))
    const last = reach(segments, SEGMENT, at, share('.reportControls > :last-child'))
    // Between the two pills, then the padding and the border of each.
    const between =
      px(declared(report, '.reportControls', 'gap'), at) + 2 * (px(declared(segments, '.group', 'padding'), at) + 1)
    expect(first.below + last.above).toBeLessThanOrEqual(between)
  })

  it('where the report’s two links are 3px apart, on the smallest phone with the largest text', () => {
    const most = { '--reach-most': declared(report, '.titleEditBtn', '--reach-most') }
    const tight = reach(buttons, REACH, { height: 24.3, root: 24, width: 320 }, most)
    expect(tight.above + tight.below).toBeLessThanOrEqual(3)
    expect(reach(buttons, REACH, { height: 16.2, root: 16, width: 320 }, most).above).toBeCloseTo(13.9)
  })

  it('between the lines of a chart’s legend', () => {
    const at = { root: 16, width: 393 }
    const inset = declared(legend, '.rowButton::after', 'inset').replace(/\s+0$/, '')
    // The area is measured from inside the line's 1px border.
    expect(-2 * (px(inset, at) + 1)).toBeCloseTo(px(declared(legend, '.rowItem', 'margin-bottom'), at))
  })
})

describe('a control in each row of a list, whose press acts at once', () => {
  it.each([2, 3].flatMap((devices) => [16, 20, 24].map((root) => ({ devices, root }))))(
    'takes no tap nearer to the next row’s: $devices devices, text at $root px',
    ({ devices, root }) => {
      const at = { height: 1.01 * root, root, width: 393 }
      const row = px(declared(push, '.row', 'min-height'), at)
      const pitch = row + px(declared(push, '.list', 'gap'), at)
      const { above, below } = reach(buttons, REACH, at, { '--row-pitch': declared(push, '.list', '--row-pitch') })
      const drawn = Array.from({ length: devices }, (_, i) => {
        const top = i * pitch + (row - at.height) / 2
        return { top, bottom: top + at.height }
      })
      for (const [i, next] of drawn.slice(1).entries()) {
        const middle = ((drawn[i]?.bottom ?? NaN) + next.top) / 2
        // Half way with text at the usual size, and all of a finger's 44px where larger text spreads the rows.
        const most = Math.min(middle - (drawn[i]?.bottom ?? NaN), (44 - at.height) / 2)
        expect(below).toBeCloseTo(most)
        expect(above).toBeCloseTo(most)
      }
    },
  )

  it('never reaches past half way, however tall the control or close the rows', () => {
    for (const height of [10, 24, 40, 60]) {
      const { above, below } = reach(buttons, REACH, { height, root: 16, width: 393 }, { '--row-pitch': '30px' })
      expect(above).toBeCloseTo(Math.max(0, 30 - height) / 2)
      expect(below).toBeCloseTo(Math.max(0, 30 - height) / 2)
    }
  })

  it('is as drawn where removing a payment cannot be undone', () => {
    expect(() => declared(batch, '.removeRow', 'composes')).toThrow('declares no composes')
    expect(batch).toMatch(/\.removeRow\s*\{/)
  })
})

describe('a day heading’s buttons', () => {
  const inset = declared(
    list,
    '.dayCollapseBtn::before,\n.dayToggleBtn::before,\n.dayAddBtn::before,\n.daySelectBtn::before',
    'inset',
  )
  const top = /^max\(.*?\)\)/.exec(inset)?.[0] ?? ''

  it.each([16, 20, 24])('reach no more than half way to the day above, with text at %i px', (root) => {
    const at = { height: 1.75 * root, root, width: 393 }
    expect(-px(top, at)).toBeGreaterThan(0)
    expect(-px(top, at)).toBeLessThanOrEqual(px(declared(list, '.list', 'gap'), at) / 2)
  })

  it('never reach down over the first row of their own day', () => {
    expect(inset.slice(top.length).trim()).toMatch(/ 0$/)
  })

  it.each([16, 20, 24])('are as tall for the day itself, which is as tall as its words, with text at %i px', (root) => {
    const at = { height: 1.1 * root, root, width: 393 }
    const heading = 1.75 * root
    const spare = (heading - at.height) / 2
    expect(px(declared(list, '.daySelectBtn::before', 'bottom'), at)).toBeCloseTo(-spare)
    expect(px(declared(list, '.daySelectBtn::before', 'top'), at)).toBeCloseTo(
      px(top, { ...at, height: heading }) - spare,
    )
  })
})

describe('the button of a date', () => {
  const trigger = sheet('components/DatePicker.module.css')

  it('cuts a date that does not fit without cutting the tap area over and under it', () => {
    const body = /\.trigger\s*\{([^{}]*)\}/.exec(trigger)?.[1] ?? ''
    // The last one wins, and a browser that does not know `clip` keeps the one before it.
    expect([...body.matchAll(/(?<!-)overflow:([^;]*);/g)].map((one) => one[1]?.trim())).toEqual([
      'hidden',
      'clip visible',
    ])
    // `clip` alone keeps a flex item as wide as its text: the date then pushes its label aside instead of being cut.
    expect(declared(trigger, '.trigger', 'min-width')).toBe('0')
  })
})

describe('a label that takes a tap past its words', () => {
  it.each([
    ['components/buttons.module.css', '.labelReach'],
    ['tabs/goals/goals.module.css', '.lifeEventSignLabel'],
  ])('has that area behind its box, which keeps its own press: %s', (file, label) => {
    expect(declared(sheet(file), `${label}::after`, 'z-index')).toBe('-1')
    // Without this the area goes behind the card too, and takes no tap at all.
    expect(declared(sheet(file), label, 'isolation')).toBe('isolate')
  })
})
