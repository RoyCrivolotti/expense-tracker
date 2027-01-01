import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// jsdom lays nothing out and has no keyboard or printer, so these read the stylesheets.

function stylesheet(file: string): string {
  return readFileSync(resolve(process.cwd(), 'src/ui', file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
}

/** What every rule with exactly this selector declares, together. */
function declarations(
  css: string,
  selector: string,
): string {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((m) =>
      m[1]!
        .split(',')
        .map((part) => part.trim())
        .includes(selector),
    )
    .map((m) => m[2])
    .join('')
}

describe('a sheet that keeps its title at the top', () => {
  const sheet = stylesheet('components/Modal.module.css')
  const question = stylesheet('components/ConfirmSheet.module.css')
  const withKeyboard = ':global(html[data-keyboard-open]) .sheet'

  it('cuts a title that somebody typed at three lines, splitting only a word wider than the sheet', () => {
    const title = declarations(sheet, '.titleBlock:first-child:has(+ .close) h2')
    expect(title).toMatch(/-webkit-line-clamp:\s*3;/)
    expect(title).toMatch(/overflow-wrap:\s*anywhere;/)
    // With Back or a pager in the row its room can be narrower than one of the app's own words.
    expect(declarations(sheet, '.header h2')).not.toMatch(/overflow|line-clamp/)
  })

  it('brings what takes focus clear of the title, but not with a keyboard up, when iOS would scroll by itself', () => {
    expect(declarations(sheet, '.sheet')).toMatch(
      /scroll-padding-top:\s*calc\(var\(--sheet-header-height, 0px\) \+ 0\.25rem\);/,
    )
    expect(declarations(question, '.sheet')).toMatch(/scroll-padding-top:\s*3\.5rem;/)
    for (const css of [sheet, question]) expect(declarations(css, withKeyboard)).toMatch(/scroll-padding-top:\s*0;/)
  })
})

describe('the layer round the expense report', () => {
  it('is let go in print, where a fixed one would hold the report to one page', () => {
    const css = stylesheet('tabs/ExpenseReportView.module.css')
    const print = css.slice(css.indexOf('@media print {') + '@media print {'.length)
    for (const part of ['.layer', '.overlay']) expect(declarations(print, part)).toMatch(/position:\s*static;/)
  })
})
