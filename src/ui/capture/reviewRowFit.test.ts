import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * A row of the To review card never squeezes its name out: where the name, the amount and the button cannot share a
 * line, the name takes it and the other two go under it. jsdom lays nothing out, so these read the stylesheet;
 * `scripts/verify-review-card.mjs` measures the rows in a browser.
 */

const css = readFileSync(resolve(process.cwd(), 'src/ui/capture/ReviewList.module.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
)

const CONDITION = 'review-row (max-width: 18rem)'

/** The body of the `@container` block with this condition. */
function containerBlock(): string {
  const start = css.indexOf(`@container ${CONDITION}`)
  if (start < 0) return ''
  const open = css.indexOf('{', start)
  let depth = 0
  for (let at = open; at < css.length; at++) {
    if (css[at] === '{') depth++
    if (css[at] === '}' && --depth === 0) return css.slice(open + 1, at)
  }
  return ''
}

/** Every rule whose selector list names exactly this selector, joined. */
function declarations(
  selector: string,
  source: string,
): string {
  const found: string[] = []
  for (const match of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = match[1]!.split(',').map((part) => part.trim())
    if (selectors.includes(selector)) found.push(match[2]!)
  }
  return found.join('\n')
}

const narrow = containerBlock()

describe('a To review row with little room', () => {
  it('turns by the width of its own row, so a row set in by a question turns first', () => {
    expect(declarations('.row', css)).toMatch(/container:\s*review-row\s*\/\s*inline-size/)
    expect(narrow).not.toBe('')
  })

  it('gives the name the first line and puts the amount and the button under it at the right', () => {
    for (const line of ['.line', '.line.plain']) {
      const rules = declarations(line, narrow)
      expect(rules, line).toMatch(/display:\s*flex/)
      expect(rules, line).toMatch(/flex-wrap:\s*wrap/)
      expect(rules, line).toMatch(/justify-content:\s*flex-end/)
    }
    const mid = declarations('.mid', narrow)
    expect(mid).toMatch(/order:\s*-1/)
    expect(mid).toMatch(/flex:\s*1 0 100%/)
  })

  it('lets the name take two lines, broken between words', () => {
    expect(declarations('.title', narrow)).toMatch(/white-space:\s*normal/)
    // The read-only row and the entry a question is about have no button round their name.
    for (const name of ['.tap .text', '.plain .title']) {
      const rules = declarations(name, narrow)
      expect(rules, name).toMatch(/-webkit-line-clamp:\s*2/)
      expect(rules, name).toMatch(/white-space:\s*normal/)
      expect(rules, name).toMatch(/overflow-wrap:\s*break-word/)
      expect(rules, name).not.toMatch(/anywhere|break-all/)
    }
  })

  it('keeps the button from reaching up over the name', () => {
    expect(declarations('.line .pill', narrow)).toMatch(/margin-top:\s*0/)
  })

  it('wins over the one-line rules, the wide-screen ones included', () => {
    const block = css.indexOf(`@container ${CONDITION}`)
    expect(block).toBeGreaterThan(css.indexOf('@media (min-width: 768px)'))
    expect(block).toBeGreaterThan(css.lastIndexOf('.line {'))
  })

  it('changes only the row itself', () => {
    const selectors = [...narrow.matchAll(/([^{}]+)\{/g)].flatMap((m) => m[1]!.split(',').map((s) => s.trim()))
    expect(selectors.length).toBeGreaterThan(0)
    for (const selector of selectors) expect(selector).toMatch(/^\.(line|mid|title|tap|plain)\b/)
  })
})
