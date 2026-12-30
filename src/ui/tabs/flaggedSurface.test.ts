import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * The opened Flagged list is one surface: a flag has no box of its own, is told from the next by a heading and a
 * hairline, and offers its actions as one line of text buttons. jsdom draws nothing, so these read the stylesheet.
 */

function stylesheet(path: string): string {
  return readFileSync(resolve(process.cwd(), path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
}

const css = stylesheet('src/ui/tabs/FlaggedCard.module.css')
const rowCss = stylesheet('src/ui/components/TransactionList.module.css')

/** The body of the one `@container` block whose condition starts with this text. */
function containerBlock(
  source: string,
  condition: string,
): string {
  const start = source.indexOf(`@container ${condition}`)
  if (start < 0) return ''
  let depth = 0
  for (let at = source.indexOf('{', start); at < source.length; at++) {
    if (source[at] === '{') depth++
    if (source[at] === '}' && --depth === 0) return source.slice(source.indexOf('{', start) + 1, at)
  }
  return ''
}

/** Every rule whose selector list names exactly this selector, joined. */
function declarations(
  selector: string,
  source = css,
): string {
  const found: string[] = []
  for (const match of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = match[1]!.split(',').map((part) => part.trim())
    if (selectors.includes(selector)) found.push(match[2]!)
  }
  return found.join('\n')
}

describe('the opened Flagged list', () => {
  it('draws no box round a flag, only a hairline between one flag and the next', () => {
    const group = declarations('.group')
    expect(group).not.toMatch(/border(-radius)?:/)
    expect(group).not.toMatch(/background:/)
    expect(declarations('.group + .group')).toMatch(/border-top:\s*1px solid var\(--color-border\)/)
    expect(declarations('.body')).not.toMatch(/border/)
    expect(declarations('.groups')).not.toMatch(/gap:/)
  })

  it('lets a long flag name and its description wrap instead of cutting them off', () => {
    for (const part of ['.summaryName', '.summaryDesc']) {
      const rules = declarations(part)
      expect(rules, part).not.toMatch(/white-space:\s*nowrap/)
      expect(rules, part).not.toMatch(/text-overflow/)
      expect(rules, part).toMatch(/overflow-wrap:\s*break-word/)
      expect(rules, part).toMatch(/max-width:\s*calc\(100cqi/)
    }
    // Shrinks to its longest word and no further: the figures move under the name before a word is broken.
    expect(declarations('.summaryBody')).toMatch(/min-width:\s*min-content/)
    expect(declarations('.summary')).toMatch(/flex-wrap:\s*wrap/)
    expect(declarations('.summary')).toMatch(/container-type:\s*inline-size/)
    // When they wrap, the figures go to the right of their line, not under the name's start.
    expect(declarations('.summaryStats')).toMatch(/margin-left:\s*auto/)
  })

  it('keeps the count and scope as whole phrases, with the total on a line of its own when they cannot share one', () => {
    expect(declarations('.rollup')).toMatch(/flex-wrap:\s*wrap/)
    // Sized from its phrases, not from nothing: a basis of 0 squeezed them to a word per line beside a long total.
    expect(declarations('.rollupBody')).toMatch(/flex:\s*1 1 auto/)
    expect(declarations('.rollupTotal')).toMatch(/margin-left:\s*auto/)
  })

  it('offers the actions as text buttons at least 44px tall, on a line that wraps', () => {
    expect(declarations('.groupActions')).toMatch(/flex-wrap:\s*wrap/)
    for (const button of ['.filterBtn', '.packBtn', '.settleBtn', '.clearAllBtn']) {
      const rules = declarations(button)
      expect(rules, button).toMatch(/min-height:\s*2\.75rem/)
      expect(rules, button).toMatch(/border:\s*0/)
      expect(rules, button).not.toMatch(/dashed/)
      expect(rules, button).toMatch(/font:\s*inherit/)
    }
  })

  it('puts Clear all last on the line, at its end, in the red of an action that takes something away', () => {
    const clearAll = declarations('.clearAllBtn')
    expect(clearAll).toMatch(/margin-left:\s*auto/)
    expect(clearAll.match(/(?<![-\w])color:\s*([^;]+);/g)?.at(-1)).toBe('color: var(--exp-danger-text);')
  })

  it('keeps a tint on Record reimbursement alone, the one that closes a claim out', () => {
    expect(declarations('.settleBtn')).toMatch(/background:\s*color-mix/)
    for (const button of ['.filterBtn', '.packBtn', '.clearAllBtn']) {
      expect(declarations(button).match(/background:\s*([^;]+);/g)).toEqual(['background: none;'])
    }
  })

  it('moves the amount of a narrow payment row under its description, in rows with a Clear flag button only', () => {
    expect(declarations('.rowWithAction', rowCss)).toMatch(/container:\s*row-with-action \/ inline-size/)
    const narrow = containerBlock(rowCss, 'row-with-action (max-width: 20rem)')
    expect(declarations('.rowMain', narrow)).toMatch(/display:\s*grid/)
    expect(declarations('.rowMain .amountRail', narrow)).toMatch(/grid-column:\s*1 \/ -1/)
    expect(declarations('.rowMain .desc', narrow)).toMatch(/-webkit-line-clamp:\s*2/)
    expect(declarations('.clearFlagBtn', narrow)).toMatch(/width:\s*44px/)
    // The transaction list's own rows (.row) are left as they are.
    for (const match of narrow.matchAll(/([^{}]+)\{/g))
      expect(match[1]!.trim()).toMatch(/^(\.rowMain|\.clearFlagBtn)\b/)
  })
})
