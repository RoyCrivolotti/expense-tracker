import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// jsdom lays nothing out, so what the header looks like is measured by `npm run verify:app-header`. Here are the two
// things its layout rests on that an edit to one file can undo without a sign of it.
const source = (path: string) => readFileSync(join(process.cwd(), 'src/ui', path), 'utf8')

const shell = source('nav/AppShell.module.css')
const picker = source('components/MonthPicker.module.css')
const refresh = source('components/RefreshButton.module.css')
const actions = source('ExpensesApp.module.css')
const theme = source('theme.css')

/** The body of the first rule whose selector is exactly `selector`. */
const rule = (
  css: string,
  selector: string,
) => new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`).exec(css)?.[1] ?? ''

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

describe('the quiet header', () => {
  it('draws no box round the menu, refresh or the month', () => {
    expect(rule(shell, '.header .hubHeader')).toMatch(/background: none;/)
    expect(rule(refresh, '.btn')).toMatch(/border: 0;[\s\S]*background: none;/)
    expect(rule(picker, '.picker')).toMatch(/border: 1px solid transparent;/)
    expect(rule(picker, '.picker')).not.toMatch(/background/)
  })

  it('gives the menu, refresh and each arrow a 44px tap area', () => {
    for (const [css, selector] of [
      [shell, '.hubHeader::before'],
      [refresh, '.btn::before'],
      [picker, '.picker button::before'],
    ] as const)
      expect(rule(css, selector)).toMatch(/position: absolute;\s*inset: min\(0px, 50% - 22px\)/)
    // Refresh reaches across the gaps either side of it and no further: 0.4rem to the name on a phone, 0.75rem wider.
    expect(rule(refresh, '.btn::before')).toMatch(
      /inset: [^;]+ -0\.5rem [^;]+ max\(-0\.4rem, min\(0px, 100% - 44px\)\);/,
    )
    expect(refresh).toMatch(/@media \(min-width: 26em\) \{\s*\.btn::before \{\s*left: max\(-0\.75rem,/)
    expect(shell).toMatch(/@media \(max-width: 26em\) \{\s*\.header \{\s*gap: 0\.4rem;/)
  })

  it('shows a press in the colour of each control', () => {
    expect(rule(shell, '.header .hubHeader:active')).toMatch(/color: var\(--color-accent\);/)
    expect(rule(refresh, '.btn:active:not(:disabled)')).toMatch(/color: var\(--color-accent\);/)
    expect(picker).toMatch(/\.picker button:not\(:disabled\):not\(\[aria-disabled='true'\]\):active \{\s*color/)
  })

  // Larger text set as the root font size moves rem and not the em steps, so these go by the header's width in rem,
  // measured in script (useHeaderRoom): a size container on the sticky header makes WebKit move the page.
  it('tightens one row by its own width in rem, and not where it has a second row', () => {
    expect(rule(shell, '.header')).not.toMatch(/container/)
    for (const css of [shell, refresh, picker, actions])
      expect(css).toMatch(/@media \(min-width: 19em\) \{\s*(\.header)?\[data-header-room='tight'\] /)
  })
})

describe('the tab bar on a phone', () => {
  it('stops the names growing at the size five fit, by its own width', () => {
    expect(rule(shell, '.bottomBar')).toMatch(/container: tab-bar \/ inline-size;/)
    expect(rule(shell, '.barList .navLabel')).toMatch(/font-size: min\(var\(--text-xs\), \(100cqi - 40px\) \/ 24\);/)
    expect(rule(shell, '.navBtn')).toMatch(/padding: 0\.45rem min\(0\.25rem, 4px\) 0\.35rem;/)
  })
})

describe('the rail of icons', () => {
  it('keeps the words of the tabs and the menu button for a screen reader, which has no other name for them', () => {
    const icons = shell.slice(shell.indexOf('@media (min-width: 768px) and (max-width: 1023px)'))
    const label = /\.railList \.navLabel,\s*\.hubRail > span:last-child \{([^}]*)\}/.exec(icons)?.[1] ?? ''
    expect(label).toMatch(/clip-path: inset\(50%\);/)
    expect(label).not.toMatch(/display: none|visibility: hidden/)
  })
})
