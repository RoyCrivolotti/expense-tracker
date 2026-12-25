import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * The To review card's heading never draws a total over its count: where the two cannot share the line the totals go
 * under the count. jsdom lays nothing out, so these read the stylesheet; `scripts/verify-review-card.mjs` measures the
 * heading in a browser.
 */

const css = readFileSync(resolve(process.cwd(), 'src/ui/capture/ReviewList.module.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
)

/** Every top-level rule whose selector list names exactly this selector, joined. */
function declarations(selector: string): string {
  const found: string[] = []
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = match[1]!.split(',').map((part) => part.trim())
    if (selectors.includes(selector)) found.push(match[2]!)
  }
  return found.join('\n')
}

describe('the To review heading with little room', () => {
  it('puts the totals on a line of their own rather than over the count', () => {
    expect(declarations('.strip')).toMatch(/flex-wrap:\s*wrap/)
    const totals = declarations('.totals')
    // min-width: 0 let the totals shrink under their widest sum, which then ran left over the count.
    expect(totals).toMatch(/min-width:\s*min-content/)
    expect(totals).not.toMatch(/min-width:\s*0/)
    expect(totals).toMatch(/flex-wrap:\s*wrap/)
    expect(totals).toMatch(/justify-content:\s*flex-end/)
  })

  it('keeps every sum whole', () => {
    expect(declarations('.total')).toMatch(/white-space:\s*nowrap/)
  })

  it('lets the count break between its words and nowhere else', () => {
    const count = declarations('.count')
    expect(count).toMatch(/min-width:\s*min-content/)
    expect(count).not.toMatch(/white-space:\s*nowrap/)
    expect(count).not.toMatch(/overflow-wrap|word-break/)
    expect(count).not.toMatch(/flex:\s*none/)
  })

  it('keeps the chevron clear of the totals on every line', () => {
    const chevron = declarations('.chevron')
    expect(chevron).toMatch(/position:\s*absolute/)
    expect(chevron).toMatch(/right:\s*1rem/)
    // Its own transform turns it when the card opens, so it is centred without one.
    expect(chevron).toMatch(/top:\s*calc\(50% - 7px\)/)
    const strip = declarations('.strip')
    expect(strip).toMatch(/position:\s*relative/)
    expect(strip).toMatch(/padding:\s*0\.5rem calc\(1rem \+ 14px \+ 0\.7rem\) 0\.5rem 1rem/)
    // The 7px and 14px above are the chevron's own size, drawn in the heading.
    const header = readFileSync(resolve(process.cwd(), 'src/ui/capture/ReviewHeader.tsx'), 'utf8')
    expect(header).toMatch(/className=\{styles\.chevron\} width="14" height="14"/)
  })
})
