import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { contrast, darkSurfaces, places, refusals } from './dark-page.mjs'

const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8')

/** The page the dark theme has now, read from the block the toggle sets. */
const theme = read('src/ui/theme.css')
const page = /html\[data-exp-theme='dark'\] \{[^}]*--exp-page: (#[0-9a-f]{6});/.exec(theme)?.[1] ?? ''

describe('the dark page’s colour', () => {
  it('is in every file that carries it or a colour that follows from it', () => {
    expect(page).toMatch(/^#[0-9a-f]{6}$/)
    const stale = Object.entries(places(page))
      .filter(([file, rewrite]) => rewrite(read(file)) !== read(file))
      .map(([file]) => file)
    // A file listed here was edited by hand, or the page was: `node scripts/dark-page.mjs '<the page>'` writes them all.
    expect(stale).toEqual([])
  })

  it('reaches what is painted before any style sheet is read, and the ground the Goals lines are lifted against', () => {
    expect(Object.keys(places(page)).sort()).toEqual([
      'index.html',
      'ios/Keel/Assets.xcassets/Background.colorset/Contents.json',
      'public/manifest.webmanifest',
      'public/pages/page.css',
      'public/privacy.html',
      'public/support.html',
      'public/terms.html',
      'src/boot/startGuard.ts',
      'src/ui/tabs/goals/scenarioInk.ts',
      'src/ui/theme.css',
    ])
  })

  it('writes a new page over the old one in each of them', () => {
    const other = page === '#101316' ? '#121518' : '#101316'
    const card = darkSurfaces(other)['--exp-card']
    const written = Object.fromEntries(
      Object.entries(places(other)).map(([file, rewrite]) => [file, rewrite(read(file))]),
    )
    expect(written['index.html']).toContain(`<meta name="theme-color" content="${other}" />`)
    expect(written['public/manifest.webmanifest']).toContain(`"background_color": "${other}"`)
    expect(written['public/manifest.webmanifest']).toContain(`"theme_color": "${other}"`)
    expect(written['src/boot/startGuard.ts']).toContain(`prefers-color-scheme:dark){:host{background:${other};`)
    expect(written['src/ui/tabs/goals/scenarioInk.ts']).toContain(`export const DARK_GROUND = '${card}'`)
    expect(written['src/ui/theme.css']?.split(`--exp-page: ${other};`)).toHaveLength(3)
    expect(written['src/ui/theme.css']?.split(`--exp-card: ${card};`)).toHaveLength(3)
    expect(written['public/pages/page.css']).toContain(`--bg: ${other};`)
    expect(written['public/privacy.html']).toContain(`content="${other}" media="(prefers-color-scheme: dark)"`)
    // The light theme is another block and keeps every value it had.
    expect(written['src/ui/theme.css']).toContain('--exp-page: #ecece8;')
    expect(written['public/pages/page.css']).toContain('--bg: #f7f7f5;')
    expect(written['public/privacy.html']).toContain('content="#f7f7f5" media="(prefers-color-scheme: light)"')
    const colours = JSON.parse(written['ios/Keel/Assets.xcassets/Background.colorset/Contents.json'] ?? '') as {
      colors: { color: { components: object } }[]
    }
    expect(colours.colors.map((entry) => entry.color.components)).toEqual([
      { red: '0xf7', green: '0xf7', blue: '0xf5', alpha: '1.000' },
      {
        red: `0x${other.slice(1, 3)}`,
        green: `0x${other.slice(3, 5)}`,
        blue: `0x${other.slice(5, 7)}`,
        alpha: '1.000',
      },
    ])
  })

  it('says so when a file no longer holds the colour where it is looked for', () => {
    expect(() => places(page)['index.html']?.('<html></html>')).toThrow(/0 times, not once/)
    expect(() => places(page)['src/ui/theme.css']?.(':root {}')).toThrow(/no :root:not/)
  })
})

describe('a page the dark theme cannot have', () => {
  it('is refused with the reason, and nothing is written', () => {
    const files = Object.keys(places(page))
    const before = files.map(read)
    for (const [value, reason] of [
      ['#ffffff', 'no colour is 1.04 to 1 lighter than #ffffff'],
      ['#808080', '--color-text (#eef1f5) would be'],
      ['#2a2d33', '--exp-expense'],
    ]) {
      const run = spawnSync(process.execPath, ['scripts/dark-page.mjs', value], { encoding: 'utf8' })
      expect(run.status, value).toBe(1)
      expect(run.stderr, value).toContain(`${value} is too light for the dark theme, so nothing was written`)
      expect(run.stderr, value).toContain(reason)
    }
    expect(files.map(read)).toEqual(before)
  })

  it('is one the words cannot be read on, so the page it has and any darker one are taken', () => {
    for (const ground of [page, '#0f1115', '#000000']) expect(refusals(ground, theme), ground).toEqual([])
    expect(refusals('#1f2228', theme).join()).toContain('--exp-danger')
  })

  it('is not judged by a theme whose words cannot be found', () => {
    expect(() => refusals(page, "html[data-exp-theme='dark'] {\n  --color-text: #ffffff;\n}")).toThrow(/does not set/)
  })
})

describe('the dark surfaces worked out from the page', () => {
  it('are the ones first tuned by hand, on the page they were tuned on', () => {
    expect(darkSurfaces('#090b0e')).toEqual({
      '--exp-page': '#090b0e',
      '--color-bg': '#0f1115',
      '--exp-card': '#212327',
      '--color-surface': '#21242a',
      '--exp-field': '#20242c',
      '--color-surface-muted': '#292d35',
      '--exp-page-line': '#2a2f38',
      '--color-border': '#31363f',
      '--exp-track': '#31363f',
    })
  })

  // From black to a grey lighter than any dark page in use, neutral ones and the theme's own blue-grey.
  it.each(['#000000', '#0f1115', '#121212', '#14171c', '#191c22', '#1c1c1e', '#1f2228', '#222222', '#2a2d33'])(
    'keep every step on a page of %s',
    (ground) => {
      const surfaces = darkSurfaces(ground)
      const card = surfaces['--exp-card']
      // The steps src/ui/themeTokens.test.ts asks of the theme, which it can only ask of the page the theme has.
      expect(Math.abs(contrast(card, ground) - 1.25)).toBeLessThanOrEqual(0.02)
      expect(contrast(surfaces['--color-surface-muted'], card)).toBeGreaterThanOrEqual(1.12)
      expect(contrast(surfaces['--color-border'], card)).toBeGreaterThanOrEqual(1.25)
      expect(contrast(surfaces['--exp-page-line'], ground)).toBeGreaterThanOrEqual(1.2)
      // A sheet is the first step up from the page, and nothing is darker than the page.
      const steps = Object.values(surfaces).map((surface) => contrast(surface, ground))
      expect(Math.min(...steps.slice(1))).toBeGreaterThan(1.02)
      expect(contrast(surfaces['--color-bg'], ground)).toBeLessThan(contrast(card, ground))
    },
  )

  it('keep each surface’s own tint: a blue-grey stays blue-grey however light the page', () => {
    for (const ground of ['#0f1115', '#191c22', '#222222']) {
      for (const surface of Object.values(darkSurfaces(ground)).slice(1)) {
        const [red, green, blue] = [1, 3, 5].map((at) => parseInt(surface.slice(at, at + 2), 16)) as [
          number,
          number,
          number,
        ]
        expect(blue, surface).toBeGreaterThan(green)
        expect(green, surface).toBeGreaterThan(red)
      }
    }
  })
})
