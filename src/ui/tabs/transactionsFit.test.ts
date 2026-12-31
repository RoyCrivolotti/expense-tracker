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
    expect(rule(tabs, '.search:placeholder-shown')).toMatch(/padding-right:\s*0\.6rem/)
  })
})

describe('the line with Flagged, Plans, Filters and Select', () => {
  it('is one line in a bar of one height, which the day headings are pinned under', () => {
    expect(rule(tabs, '.listTools')).not.toMatch(/flex-wrap/)
    expect(rule(tabs, '.resultBar')).toMatch(/height:\s*var\(--txn-bar-h\)/)
    expect(rule(tabs, '.listActions')).toMatch(/margin-left:\s*auto/)
  })

  it('has one gap over the buttons and under them, and counts it in the height of the bar', () => {
    const stack = rule(tabs, '.txnStack')
    expect(stack).toMatch(/[^-]gap:\s*var\(--txn-stack-gap\)/)
    expect(stack).toMatch(/--txn-bar-h:\s*calc\(3 \* var\(--txn-row-gap\) - var\(--txn-stack-gap\)/)
    const bar = rule(tabs, '.resultBar')
    expect(bar).toMatch(/[^-]gap:\s*var\(--txn-row-gap\)/)
    expect(bar).toMatch(/padding:\s*calc\(var\(--txn-row-gap\) - var\(--txn-stack-gap\)\) 1rem 0/)
  })

  it('is not held on a screen too short for it, a day heading, the selection bar and a row, and the headings know', () => {
    const stack = rule(tabs, '.txnStack')
    const short = Number(/--txn-unpin:\s*clamp\(0px, \(([\d.]+)rem - 100svh\) \* 100000, 1000000px\)/.exec(stack)?.[1])
    // In rem, at 150% text: a 320 by 568px phone, where no row was left to tick, is 23.7, and a 393 by 852px one is 35.5.
    expect(short).toBeGreaterThan(568 / 24)
    expect(short).toBeLessThan(852 / 24)
    // At the usual size a 320 by 568px phone holds it, and one on its side, 430px high at most, does not.
    expect(short).toBeLessThan(568 / 16)
    expect(short).toBeGreaterThan(430 / 16)
    expect(stack).toMatch(/--txn-bar-pinned:\s*max\(0px, var\(--txn-bar-h\) - var\(--txn-unpin\)\)/)
    expect(rule(tabs, '.resultBar')).toMatch(/top:\s*calc\([^;]*- var\(--txn-unpin\)\s*\)/)
    const list = readFileSync(resolve(process.cwd(), 'src/ui/components/TransactionList.module.css'), 'utf8')
    for (const heading of ['.dayHeaderRow', '.dayHeaderSelect']) {
      expect(rule(list, heading), heading).toMatch(/top:\s*calc\([^;]*var\(--txn-bar-pinned, 0px\)/)
    }
  })

  it('gives each button 44px to press, in width too where only its icon is left', () => {
    const button = rule(tabs, '.listTools button')
    expect(button).toMatch(/position:\s*relative/)
    expect(button).toMatch(/min-width:\s*44px/)
    const drawn = Number(/height:\s*([\d.]+)rem/.exec(rule(tabs, '.listTools'))?.[1])
    const reach = /inset:\s*-([\d.]+)rem 0 -([\d.]+)rem/.exec(rule(tabs, '.listTools button::after'))
    expect((drawn + Number(reach?.[1]) + Number(reach?.[2])) * 16).toBeGreaterThanOrEqual(44)
  })

  /** The widest bar, in rem, at which a query folds what exactly this selector names. */
  const foldsAt = (selector: string) =>
    Math.max(
      ...containerQueries(tabs)
        .filter(({ body }) =>
          [...body.matchAll(/([^{}]+)\{/g)].some((found) =>
            found[1]!.split(',').some((one) => one.trim().replace(/\s+/g, ' ') === selector),
          ),
        )
        .map(({ condition }) => widthOf(condition)),
    )
  const flagged = '.listTools:has([data-flagged])'

  it('folds the word Flagged first, then Filters, then Plans, and the count last', () => {
    const order = ['flaggedWord', 'filterToggleText', 'plansWord'].map((word) => foldsAt(`${flagged} .${word}`))
    expect(order).toEqual([...order].sort((a, b) => b - a))
    expect(new Set(order).size).toBe(3)
    const count = containerQueries(tabs).filter(({ body }) => body.includes('.flaggedCount'))
    expect(count).toHaveLength(1)
    // 13.6rem is a 375px phone with text at 150%, where the count still shows; 11.3rem is a 320px one.
    expect(widthOf(count[0]!.condition)).toBeLessThan(13.6)
  })

  it('keeps every word at 393px, whose bar is 22.56rem, with rows flagged and no filter on', () => {
    expect(foldsAt(`${flagged} .listShortcuts .filterToggleIcon`)).toBeLessThan(22.56)
    expect(foldsAt(`${flagged} .flaggedWord`)).toBeLessThan(22.56)
  })

  it('folds a step sooner with a filter on, when the Filters button carries its count', () => {
    for (const word of ['flaggedWord', 'filterToggleText', 'plansWord']) {
      expect(foldsAt(`.resultBar[data-filtered] ${flagged} .${word}`), word).toBeGreaterThan(
        foldsAt(`${flagged} .${word}`),
      )
    }
  })

  it('reads out every word it folds', () => {
    const folding = containerQueries(tabs).flatMap(({ body }) =>
      [...body.matchAll(/([^{}]*(?:Word|ToggleText|flaggedCount))\s*\{([^{}]*)\}/g)].map((match) => match[2]!),
    )
    expect(folding.length).toBeGreaterThan(5)
    for (const declarations of folding) expect(readOutOnly(declarations)).toBe(true)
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

describe('the line with the count and net spend', () => {
  it('stays on one line, its text held to a share of the bar where larger text would outgrow it', () => {
    const stats = rule(tabs, '.resultStats')
    expect(stats).toMatch(/white-space:\s*nowrap/)
    expect(stats).toMatch(/font-size:\s*min\(var\(--text-sm\), [\d.]+cqi\)/)
    expect(rule(tabs, '.resultBar')).toMatch(/container-type:\s*inline-size/)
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
