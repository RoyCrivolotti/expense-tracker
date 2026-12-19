import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// jsdom lays nothing out, so what the header looks like is measured by `npm run verify:app-header`. Here are the two
// things its layout rests on that an edit to one file can undo without a sign of it.
const source = (path: string) => readFileSync(join(process.cwd(), 'src/ui', path), 'utf8')

const shell = source('nav/AppShell.module.css')
const picker = source('components/MonthPicker.module.css')
const theme = source('theme.css')

/** The stylesheet's `max-width: <n>em` steps, widest first. */
const steps = (css: string) => [...css.matchAll(/@media \(max-width: (\d+)em\)/g)].map((match) => Number(match[1]))

describe('the app header on a phone', () => {
  it('never takes width from the name', () => {
    const title = /\n\.title \{([^}]*)\}/.exec(shell)?.[1] ?? ''
    expect(title).toMatch(/flex: 1 0 auto;/)
    expect(title).not.toMatch(/overflow|text-overflow|min-width/)
  })

  it('tightens the month control at the widths the header tightens at', () => {
    expect(steps(shell)).toEqual([26, 22, 19])
    expect(steps(picker)).toEqual([30, 26, 22])
  })

  it('tells what sticks under it about the second row at the width it gets one', () => {
    expect(shell).toMatch(/@media \(max-width: 19em\) \{\s*\.header \{\s*flex-wrap: wrap;/)
    expect(theme).toMatch(/@media \(max-width: 19em\) \{\s*:root \{\s*--exp-header:/)
  })
})
