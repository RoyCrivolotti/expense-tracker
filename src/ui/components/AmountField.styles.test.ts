import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AMOUNT_STEPS } from './amountFit'

/** The declarations of every rule of AmountField.module.css for `selector`, without comments. */
function rules(selector: string): string[] {
  const css = readFileSync(resolve(process.cwd(), 'src/ui/components/AmountField.module.css'), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  )
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((m) => m[1]?.split(',').some((part) => part.trim() === selector))
    .map((m) => m[2] ?? '')
}

/** The one rule for `selector`. */
function rule(selector: string): string {
  const found = rules(selector)
  expect(found, selector).toHaveLength(1)
  return found[0] ?? ''
}

const fontSize = (selector: string) =>
  rule(selector)
    .match(/font-size:\s*([^;]+);/)?.[1]
    ?.trim()

// jsdom applies no stylesheet, so what these rules do is measured in a browser (verify-sheet-keyboard.mjs and the PR's
// fit runs); this keeps the rules that make it so.
describe('the amount stylesheet', () => {
  it('has a size for every step amountFit.ts goes through, largest first', () => {
    const rems = AMOUNT_STEPS.map((step) => fontSize(`.line[data-size='${step}']`))
    expect(rems).toEqual(['2.5rem', '2rem', '1.5rem', '1.25rem', 'max(1rem, 16px)'])
  })

  it('never draws the amount under 16px, under which iOS zooms the page on focus', () => {
    expect(fontSize(".line[data-size='smallest']")).toBe('max(1rem, 16px)')
  })

  it('out-ranks the theme’s 16px rule for fields, or a phone would draw the amount at 16px', () => {
    const body = rule(
      ".input:not([type='checkbox']):not([type='radio']):not([type='range']):not([type='color']):not([type='hidden'])",
    )
    expect(body).toMatch(/font-size:\s*1em\s*!important\s*;/)
  })

  it('keeps one height at every size, so nothing below moves while an amount is typed', () => {
    const body = rules('.input').join('\n')
    expect(body).toMatch(/(^|;|\s)height:\s*3\.125rem\s*;/)
    expect(body).toMatch(/line-height:\s*3\.125rem\s*;/)
    // 3.125rem is the largest size's 2.5rem with room for its line.
    expect(fontSize(".line[data-size='large']")).toBe('2.5rem')
  })

  it('draws the empty hint at the weight of plain text, so it does not read as a typed zero', () => {
    expect(rule('.input::placeholder')).toMatch(/font-weight:\s*var\(--weight-text\)\s*;/)
  })
})
