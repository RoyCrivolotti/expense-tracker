import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * A day of the See all sheet stays under the sheet's header while its rows scroll, with no strip between the two for a
 * row to show through.
 * jsdom lays nothing out, so these read the stylesheets.
 */

function stylesheet(path: string): string {
  return readFileSync(resolve(process.cwd(), path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
}

/** The first top-level rule whose selector list names exactly this selector. */
function rule(
  css: string,
  selector: string,
): string {
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (
      match[1]!
        .split(',')
        .map((part) => part.trim())
        .includes(selector)
    )
      return match[2]!
  }
  return ''
}

describe('a day of the See all sheet', () => {
  it('meets the sheet’s header once it is pinned', () => {
    const day = rule(stylesheet('src/ui/capture/ReviewList.module.css'), '.day')
    expect(day).toMatch(/position:\s*sticky/)
    expect(day).toMatch(/top:\s*calc\(var\(--sheet-header-height, 0px\) - 1rem\)/)
  })

  it('takes back exactly the sheet’s own padding', () => {
    // A pinned box stops at the sheet's padding: with top at 0 the rows showed through the 1rem above it.
    const sheet = rule(stylesheet('src/ui/components/Modal.module.css'), '.sheet')
    expect(sheet).toMatch(/padding:\s*1rem /)
    const header = rule(stylesheet('src/ui/components/Modal.module.css'), '.header')
    expect(header).toMatch(/top:\s*-1rem/)
  })
})
