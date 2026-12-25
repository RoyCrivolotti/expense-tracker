import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * The rules that keep the Transactions tab's text whole at 320px and with larger text. jsdom draws nothing, so these
 * read the stylesheets: each test names the rule a fit fault came back through when it was taken out.
 */

/** A stylesheet in src/ui/tabs, without its comments. */
function stylesheet(file: string): string {
  return readFileSync(resolve(process.cwd(), 'src/ui/tabs', file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
}

/** The declarations of the first rule with exactly this selector, a container query's included. */
function rule(
  css: string,
  selector: string,
): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?:^|[{};\\s])${escaped}\\s*\\{([^{}]*)\\}`).exec(css)?.[1] ?? ''
}

/** The body of every `@container` query, with the condition it was written under. */
function containerQueries(css: string): { condition: string; body: string }[] {
  const found: { condition: string; body: string }[] = []
  for (const match of css.matchAll(/@container\s*([^{]*)\{/g)) {
    let depth = 1
    let at = (match.index ?? 0) + match[0].length
    const start = at
    while (depth > 0 && at < css.length) {
      if (css[at] === '{') depth++
      if (css[at] === '}') depth--
      at++
    }
    found.push({ condition: match[1]!.trim(), body: css.slice(start, at - 1) })
  }
  return found
}

/** Hidden from sight but still read out: a clipped box, never `display: none`, which would take the words away. */
function readOutOnly(declarations: string): boolean {
  return /clip-path:\s*inset\(50%\)/.test(declarations) && !/display:\s*none/.test(declarations)
}

/** The width in a `max-width: …rem` condition. */
function widthOf(condition: string): number {
  return Number(/max-width:\s*([\d.]+)rem/.exec(condition)?.[1])
}

const tabs = stylesheet('tabs.module.css')
const upcoming = stylesheet('UpcomingGroup.module.css')

describe('the search line', () => {
  it('sizes the glass in px, as phones hold the field’s text at 16px whatever the text size', () => {
    const icon = rule(tabs, '.searchIcon')
    for (const property of ['left', 'width', 'height']) {
      expect(new RegExp(`${property}:\\s*\\d+px`).test(icon), property).toBe(true)
    }
  })

  it('leaves the hint room on the left that does not grow with larger text', () => {
    const padding = /padding:\s*([^;]+);/.exec(rule(tabs, '.search'))?.[1] ?? ''
    const left = padding.trim().split(/\s+(?![^(]*\))/)[3] ?? ''
    expect(left).toMatch(/px/)
    expect(left).not.toMatch(/rem/)
  })

  it('gives the clear button’s room back while the hint shows', () => {
    expect(rule(tabs, '.search:placeholder-shown')).toMatch(/padding-right:\s*0\.75rem/)
  })
})

describe('the line with Flagged, Plans and Select', () => {
  it('wraps rather than cutting, with Select kept to the right', () => {
    expect(rule(tabs, '.listTools')).toMatch(/flex-wrap:\s*wrap/)
    expect(rule(tabs, '.selectBtn')).toMatch(/margin-left:\s*auto/)
  })

  it('takes no room when it holds nothing', () => {
    expect(rule(tabs, '.listTools:empty')).toMatch(/display:\s*none/)
  })
})

describe('the small buttons beside the list', () => {
  it('give Flagged, Plans and Select a tap area of 44px, above and below what is drawn', () => {
    expect(rule(tabs, '.listTools button')).toMatch(/position:\s*relative/)
    expect(rule(tabs, '.listTools button::after')).toMatch(/inset:\s*-0\.6rem 0/)
  })

  it('give the Filters button the same, and its icon alone a 44px width', () => {
    expect(rule(tabs, '.resultBar .filterToggle')).toMatch(/min-width:\s*2\.75rem/)
    expect(rule(tabs, '.resultBar .filterToggle')).toMatch(/position:\s*relative/)
    expect(rule(tabs, '.resultBar .filterToggle::after')).toMatch(/inset:\s*-0\.6rem 0/)
  })
})

describe('the Filters sheet', () => {
  it('never makes a field narrower than a chosen value of about 17 characters and its arrow', () => {
    const fields = rule(tabs, '.filterFields')
    const min = /--filter-field-min:\s*calc\((\d+)px/.exec(fields)?.[1]
    expect(Number(min)).toBeGreaterThanOrEqual(140)
    expect(fields).toMatch(/repeat\(auto-fill,\s*minmax\(max\(var\(--filter-field-min\)/)
    expect(rule(tabs, ".filterFields[data-columns='2']")).toMatch(/var\(--filter-field-min\)/)
  })
})

describe('the selection bar', () => {
  it('puts its buttons on a line of their own when they and the count do not fit', () => {
    expect(rule(tabs, '.batchBar')).toMatch(/flex-wrap:\s*wrap/)
    expect(rule(tabs, '.batchActions')).toMatch(/margin-left:\s*auto/)
  })

  it('lets the buttons themselves wrap, on the right, when even their own line is too narrow', () => {
    const actions = rule(tabs, '.batchActions')
    expect(actions).toMatch(/flex-wrap:\s*wrap/)
    expect(actions).toMatch(/justify-content:\s*flex-end/)
  })
})

describe('the bar with the count and net spend', () => {
  it('stacks the two where they do not share a line, keeping the bar’s height', () => {
    const stats = rule(tabs, '.resultStats')
    expect(stats).toMatch(/flex-wrap:\s*wrap/)
    expect(stats).toMatch(/min-width:\s*0/)
    expect(rule(tabs, '.resultBar')).toMatch(/height:\s*var\(--txn-bar-h\)/)
  })

  it('keeps "Net spend" drawn but for a filter on at the narrowest size, and the count’s gap on its left', () => {
    expect(rule(tabs, '.resultBar')).toMatch(/container-type:\s*inline-size/)
    expect(rule(tabs, '.resultLabel')).toMatch(/margin-left:\s*calc\(0\.75rem - 0\.3em\)/)
    const queries = containerQueries(tabs)
    const hiding = queries.filter((query) => /\.resultLabel\s*\{/.test(query.body))
    expect(hiding).toHaveLength(1)
    expect(hiding[0]!.body).toMatch(/\.resultBar\[data-filtered\] \.resultLabel\s*\{/)
    expect(readOutOnly(rule(hiding[0]!.body, '.resultBar[data-filtered] .resultLabel'))).toBe(true)
    // 11.5rem of bar content is 320px with text at 150% (11.3rem); 320px at 125% is 14.4rem.
    expect(widthOf(hiding[0]!.condition)).toBeLessThanOrEqual(11.5)
  })

  it('reads "Filters" out only where the stacked label needs its room, a step sooner with a filter on', () => {
    const queries = containerQueries(tabs)
    const always = queries.find((query) => /\.resultBar \.filterToggleText\s*\{/.test(query.body))
    const filtered = queries.find((query) => /\.resultBar\[data-filtered\] \.filterToggleText\s*\{/.test(query.body))
    expect(readOutOnly(rule(always!.body, '.resultBar .filterToggleText'))).toBe(true)
    expect(readOutOnly(rule(filtered!.body, '.resultBar[data-filtered] .filterToggleText'))).toBe(true)
    // At 393px with text at 150% the bar's content is 14.4rem: "Filters" stays there unless a filter is on.
    expect(widthOf(always!.condition)).toBeLessThan(14.3)
    expect(widthOf(filtered!.condition)).toBeGreaterThan(widthOf(always!.condition))
  })
})

describe('an Upcoming row', () => {
  it('stacks its amount over Add where the row is narrow', () => {
    expect(rule(upcoming, '.row')).toMatch(/container-type:\s*inline-size/)
    const narrow = containerQueries(upcoming).find((query) => /\.end\s*\{/.test(query.body))
    expect(narrow?.condition).toMatch(/max-width:\s*[\d.]+rem/)
    // The row is 18rem wide at 320px, where the amount and Add squeezed the description, and 21.4rem at 375px,
    // where they sit side by side.
    expect(widthOf(narrow!.condition)).toBeGreaterThan(18)
    expect(widthOf(narrow!.condition)).toBeLessThan(21.4)
    expect(rule(narrow!.body, '.end')).toMatch(/flex-direction:\s*column/)
  })

  it('lets a part of its second line break between words, the dot kept with the word before it', () => {
    expect(rule(upcoming, '.meta')).toMatch(/flex-wrap:\s*wrap/)
    expect(rule(upcoming, '.meta > *')).not.toMatch(/white-space:\s*nowrap/)
    expect(rule(upcoming, '.meta > :not(:last-child)::after')).toMatch(/content:\s*'\\00a0·'/)
  })
})
