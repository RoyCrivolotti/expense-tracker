import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// jsdom lays nothing out and has no printer, so this reads the stylesheet.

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

describe('the layer round the expense report', () => {
  it('is let go in print, where a fixed one would hold the report to one page', () => {
    const css = stylesheet('tabs/ExpenseReportView.module.css')
    const print = css.slice(css.indexOf('@media print {') + '@media print {'.length)
    for (const part of ['.layer', '.overlay']) expect(declarations(print, part)).toMatch(/position:\s*static;/)
  })
})
