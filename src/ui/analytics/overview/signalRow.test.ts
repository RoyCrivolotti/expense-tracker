import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

describe('the Overview signal row', () => {
  // jsdom does no layout, so the rule is read from the stylesheet.
  const css = readFileSync(resolve(process.cwd(), 'src/ui/analytics/overview/overview.module.css'), 'utf8')

  it('never makes a card wider than the row: 14rem at large text is more than a narrow phone leaves', () => {
    expect(css.match(/\.signalRow \{([^}]*)\}/)?.[1]).toMatch(/minmax\(min\(14rem, 100%\), 1fr\)/)
  })
})
