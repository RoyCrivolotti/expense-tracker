// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  baselineGrowth,
  formatBaseline,
  judge,
  measuredOn,
  movedEngines,
  parseBaseline,
  recordBaseline,
} from './compare.mjs'

const fault = (over: Record<string, unknown> = {}) => ({
  engine: 'chromium',
  screen: 'transactions',
  size: '320@100',
  rule: 'field',
  element: 'input.search "Search…"',
  px: 20,
  ...over,
})
const ran = { engines: ['chromium'], screens: ['transactions', 'dashboard'], sizes: ['320@100', '375@100', '375@150'] }
const baselineOf = (text: string) => parseBaseline(`# header\n${text}`)
const SEARCH = 'transactions | field | input.search "Search…"'

describe('the fit baseline', () => {
  it('reads and writes the same lines, sizes in order, each with its pixels', () => {
    const text = `${SEARCH} | chromium 375@100:12.5 320@100:20 | webkit 320@100:19\n`
    expect(formatBaseline(baselineOf(text), '# header')).toBe(
      `# header\n${SEARCH} | chromium 320@100:20 375@100:12.5 | webkit 320@100:19\n`,
    )
  })

  it('refuses a line without sizes, and a size without its pixels', () => {
    expect(() => parseBaseline('transactions | field | input')).toThrow(/no sizes/)
    expect(() => parseBaseline(`${SEARCH} | chromium 320@100`)).toThrow(/320@100:12.5/)
  })

  it('fails a fault the baseline lacks, and passes one it has', () => {
    const baseline = baselineOf(`${SEARCH} | chromium 320@100:20`)
    const { fresh, known } = judge([fault(), fault({ size: '375@150' })], [], baseline, ran)
    expect(known.map((f) => f.size)).toEqual(['320@100'])
    expect(fresh.map((f) => f.size)).toEqual(['375@150'])
  })

  it('fails a known fault that grew by more than 4px, and passes one that grew by less', () => {
    const baseline = baselineOf(`${SEARCH} | chromium 320@100:20 375@100:20`)
    const { worse } = judge([fault({ px: 24 }), fault({ size: '375@100', px: 24.5 })], [], baseline, ran)
    expect(worse.map((f) => `${f.size} ${f.was}→${f.px}`)).toEqual(['375@100 20→24.5'])
  })

  it('judges a sheet with the keyboard up by whether it is out of reach, not by how far', () => {
    const SHEET = 'add-expense | keyboard | dialog "New transaction"'
    const baseline = baselineOf(`${SHEET} | webkit 320@100:86`)
    const found = [
      fault({
        engine: 'webkit',
        screen: 'add-expense',
        rule: 'keyboard',
        element: 'dialog "New transaction"',
        px: 236,
      }),
    ]
    expect(judge(found, [], baseline, { ...ran, engines: ['webkit'], screens: ['add-expense'] }).worse).toEqual([])
    expect(baselineGrowth(baseline, baselineOf(`${SHEET} | webkit 320@100:236`))).toEqual([])
  })

  it('does not count a measured fault of 2px or less as new, but counts it as the known one still there', () => {
    const baseline = baselineOf(`${SEARCH} | chromium 320@100:20`)
    const { fresh, gone } = judge([fault({ px: 0.6 }), fault({ size: '375@100', px: 1.9 })], [], baseline, ran)
    expect(fresh).toEqual([])
    expect(gone).toEqual([])
  })

  it('counts a small control as new at any size under 44px', () => {
    const { fresh } = judge([fault({ rule: 'target', element: 'button "Next"', px: 0.5 })], [], new Map(), ran)
    expect(fresh).toHaveLength(1)
  })

  it('fails a baseline line the run no longer finds, only where the run looked', () => {
    const baseline = baselineOf(
      [
        `${SEARCH} | chromium 320@100:20 430@100:3 | webkit 320@100:20`,
        'goals-chart | cut | span "Long" | chromium 320@100:5',
      ].join('\n'),
    )
    const { gone } = judge([], [], baseline, ran)
    expect(gone).toEqual([{ key: SEARCH, engine: 'chromium', size: '320@100' }])
  })

  it('takes out what the allow-list allows, and fails an allowance that allowed nothing', () => {
    const allowed = [
      { screen: 'transactions', rule: 'scroll-x', element: 'div.table "Date"', reason: 'A wide table that scrolls.' },
      { screen: 'dashboard', rule: 'cut', element: 'span.name "Long"', reason: 'Long names end in an ellipsis.' },
    ]
    const found = [fault({ rule: 'scroll-x', element: 'div.table "Date"' })]
    const { fresh, unusedAllowed } = judge(found, allowed, new Map(), ran)
    expect(fresh).toEqual([])
    expect(unusedAllowed.map((a) => a.screen)).toEqual(['dashboard'])
  })

  it('matches an allowance by how a name starts, and only at the sizes it lists', () => {
    const allowed = [
      {
        screen: 'analytics-chips-*',
        rule: 'scroll-x',
        element: 'div.chipStrip *',
        sizes: ['320@100'],
        reason: 'The options scroll on the narrowest phone, with a fade on each side.',
      },
    ]
    const strip = (
      size: string,
      screen = 'analytics-chips-month',
    ) => fault({ screen, size, rule: 'scroll-x', element: 'div.chipStrip "Month vs last month"' })
    const chipsRan = { ...ran, screens: ['analytics-chips-month', 'analytics-chips-ytd'] }
    const found = [strip('320@100'), strip('375@100', 'analytics-chips-ytd')]
    const { fresh, unusedAllowed } = judge(found, allowed, new Map(), chipsRan)
    expect(fresh.map((f) => `${f.screen} ${f.size}`)).toEqual(['analytics-chips-ytd 375@100'])
    expect(unusedAllowed).toEqual([])
  })

  it('never lets the allow-list cover a rule other than a cut or a sideways strip', () => {
    const allowed = [
      { screen: 'transactions', rule: 'field', element: 'input.search "Search…"', reason: 'x'.repeat(40) },
    ]
    expect(judge([fault()], allowed, new Map(), ran).fresh).toHaveLength(1)
  })

  it('records by taking out what a run no longer finds, keeping the smaller measure, and never adds a fault', () => {
    const baseline = baselineOf(
      [
        `${SEARCH} | chromium 320@100:20 375@100:20 | webkit 320@100:20`,
        'goals-chart | cut | span "Long" | chromium 320@100:5',
      ].join('\n'),
    )
    const found = [fault({ size: '375@100', px: 14 }), fault({ size: '375@150' }), fault({ rule: 'cut', element: 'x' })]
    expect(formatBaseline(recordBaseline(baseline, found, ran), '#')).toBe(
      [
        '#',
        'goals-chart | cut | span "Long" | chromium 320@100:5',
        `${SEARCH} | chromium 375@100:14 | webkit 320@100:20`,
        '',
      ].join('\n'),
    )
  })

  it('takes everything past the margin for an engine with no line yet, which is how its lines were first made', () => {
    const next = recordBaseline(new Map(), [fault(), fault({ size: '375@100', px: 1.5 })], ran)
    expect(formatBaseline(next, '#')).toBe(`#\n${SEARCH} | chromium 320@100:20\n`)
    const webkitOnly = baselineOf(`${SEARCH} | webkit 320@100:19`)
    const both = recordBaseline(webkitOnly, [fault(), fault({ engine: 'webkit', size: '375@100' })], {
      ...ran,
      engines: ['chromium', 'webkit'],
    })
    expect(formatBaseline(both, '#')).toBe(`#\n${SEARCH} | chromium 320@100:20\n`)
  })

  it('reads which system each engine was measured on, a Mac for WebKit before the file said it', () => {
    expect(measuredOn('# a header\n# Measured on: chromium linux, webkit linux\n')).toEqual({
      chromium: 'linux',
      webkit: 'linux',
    })
    expect(measuredOn('# a header\n')).toEqual({ chromium: 'linux', webkit: 'darwin' })
  })

  // CI judges an engine only on the system the file names, and leaves an engine out of the "only shrinks" rule in the change
  // that renames it. Changing this line is moving an engine to another system, for whoever reviews it to see.
  it('has both engines measured on the Linux runner in the real file', () => {
    const file = readFileSync(new URL('./baseline.txt', import.meta.url), 'utf8')
    expect(file.match(/^# Measured on: .*$/gm)).toEqual(['# Measured on: chromium linux, webkit linux'])
  })

  it('does not compare an engine measured on another system than the base branch’s, and still compares the other', () => {
    const now = '# Measured on: chromium linux, webkit linux\n'
    expect(movedEngines('# a header\n', now)).toEqual(['webkit'])
    expect(movedEngines(now, now)).toEqual([])
    const base = baselineOf(`${SEARCH} | chromium 320@100:20 | webkit 320@100:9`)
    const head = baselineOf(`${SEARCH} | chromium 320@100:22 | webkit 320@100:30`)
    expect(baselineGrowth(base, head, ['webkit'])).toEqual([`${SEARCH} | chromium 320@100: 20px there, 22px here`])
    expect(baselineGrowth(base, head)).toHaveLength(2)
  })

  it('finds every line, size and grown measure a change adds to the baseline, and nothing in what it takes out', () => {
    const base = baselineOf(`${SEARCH} | chromium 320@100:20 375@100:10`)
    expect(baselineGrowth(base, baselineOf(`${SEARCH} | chromium 320@100:20`))).toEqual([])
    expect(baselineGrowth(base, baselineOf(`${SEARCH} | chromium 320@100:18 375@100:10`))).toEqual([])
    expect(baselineGrowth(base, baselineOf(`${SEARCH} | chromium 320@100:22 375@100:10`))).toEqual([
      `${SEARCH} | chromium 320@100: 20px there, 22px here`,
    ])
    const grown = baselineOf(
      [
        `${SEARCH} | chromium 320@100:20 375@100:13 393@100:4 | webkit 320@100:9`,
        'dashboard | target | button "Next" | chromium 320@100:16',
      ].join('\n'),
    )
    expect(baselineGrowth(base, grown)).toEqual([
      `${SEARCH} | chromium 375@100: 10px there, 13px here`,
      `${SEARCH} | chromium 393@100: not in the base branch's baseline`,
      `${SEARCH} | webkit 320@100: not in the base branch's baseline`,
      `dashboard | target | button "Next" | chromium 320@100: not in the base branch's baseline`,
    ])
  })
})
