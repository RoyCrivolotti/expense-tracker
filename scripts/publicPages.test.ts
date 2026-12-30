// @vitest-environment node
// The pages that open with no sign-in: `public/privacy.html`, `terms.html` and `support.html` (docs/PUBLIC-PAGES.md). What
// browsers and the service worker make of them is in `verify-public-pages.mjs`.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PUBLIC_PAGES, isItsOwnPage, marksOf } from './publicPageMarks.mjs'

const ROOT = join(import.meta.dirname, '..')
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8')

const pages = PUBLIC_PAGES.map((page) => ({ ...page, name: page.path.slice(1), html: read(`public/${page.file}`) }))
const css = read('public/pages/page.css')

const CONTACT = '[To fill in: the contact address]'
const DATE = '[To fill in: the date this text takes effect]'
const ON_REQUEST = '[Not true yet: waits for a way for us to delete an account when asked]'
const BUYING = '[Not true yet: waits for Keel to open the subscription screen in the iPhone app]'
const NOTICE = '[Not true yet: waits for a way to show a notice in Keel]'

/** Every mark of every page, in order. */
const OPEN: Record<string, string[]> = {
  privacy: [
    DATE,
    '[Not true yet: waits for the iPhone app and this address to be open to the public]',
    '[To fill in: the name and postal address of the person or company that runs Keel]',
    BUYING,
    '[Not true yet: waits for the free month to be built]',
    '[To confirm in the Cloudflare account: what these notes hold, and for how long]',
    '[To confirm in the Cloudflare account: the 14 and the 30 days]',
    '[Not true yet: waits for the automatic deletion and the free month to be built]',
    '[Not true yet: waits for the free month to be built]',
    ON_REQUEST,
    ON_REQUEST,
    NOTICE,
    CONTACT,
  ],
  terms: [
    DATE,
    '[Not true yet: waits for the iPhone app and this address to be open to the public, and for the screen where a new person accepts these terms]',
    '[To fill in: the name and postal address of the person or company that sells Keel]',
    '[Not true yet: this part, Cancelling and Refunds wait for Keel to open the subscription screen in the iPhone app, and for Keel’s own free month to be built]',
    '[Not true yet: waits for the grace period to be set up with Apple]',
    BUYING,
    '[Not true yet: waits for the automatic deletion, the screen that shows its date, and the free month]',
    '[Not true yet: waits for a way for us to close an account, and to show a notice in Keel]',
    NOTICE,
    '[To fill in: the law that applies and the courts that decide]',
    CONTACT,
  ],
  support: [CONTACT, BUYING],
}

describe('the list of the pages', () => {
  it('has every page there is, so that none is served unchecked or from an old copy', () => {
    const files = readdirSync(join(ROOT, 'public'), { recursive: true }).map(String)
    expect(files.filter((file) => /\.html?$/i.test(file)).sort()).toEqual(pages.map(({ file }) => file).sort())
  })

  it('tells each by its own heading', () => {
    for (const { html, path, heading } of pages) {
      expect(isItsOwnPage({ heading }, html), path).toBe(true)
      for (const other of pages) if (other.path !== path) expect(isItsOwnPage(other, html), path).toBe(false)
    }
  })
})

describe('what a page still leaves open', () => {
  it('is listed below for every page', () => {
    expect(pages.map(({ name }) => name)).toEqual(Object.keys(OPEN))
  })

  // None may be left when a host of the app's own sign-in goes live. One that is settled or built goes from the page and
  // from here in the same change, so that a promise the app does not keep is never published unmarked by accident.
  it.each(Object.entries(OPEN))('on /%s is marked, and is all of this', (name, expected) => {
    expect(marksOf(pages.find((page) => page.name === name)!.html)).toEqual(expected)
  })
})

describe('what /support quotes of the app', () => {
  it('is a line the app shows', () => {
    const support = pages.find(({ name }) => name === 'support')!.html
    const quoted = [...support.matchAll(/“([^”]+)”/g)].map(([, line]) => line)
    // Read as text: a test of the scripts does not load the app's code.
    const words = read('src/ui/subscription/subscriptionWords.ts')
    expect(quoted.length).toBeGreaterThan(0)
    for (const line of quoted) expect(words, line).toContain(`'${line}'`)
  })
})

describe.each(pages)('/$name', ({ html }) => {
  it('has no script, and only the stylesheet and pictures of its own', () => {
    expect(html).not.toMatch(/<script|<style|\sstyle=|\son[a-z]+=/i)
    const loaded = [...html.matchAll(/<link [^>]*href="([^"]+)"/g)].map(([, href]) => href)
    expect(loaded).toEqual(['/favicon-32.png', '/favicon.svg', '/pages/page.css'])
    for (const file of loaded) expect(existsSync(join(ROOT, 'public', file)), file).toBe(true)
  })

  it('links to the other pages and the app, and out of Keel only over https', () => {
    const links = [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map(([, href]) => href)
    const paths = PUBLIC_PAGES.map(({ path }) => path)
    expect(links).toEqual(expect.arrayContaining(['/', ...paths]))
    const own = new Set(['/', ...paths, '#contact'])
    for (const link of links.filter((href) => !own.has(href))) expect(link).toMatch(/^https:\/\//)
  })

  it('has something in #root, without which the iPhone app takes it for a page that failed', () => {
    expect(html).toMatch(/<div id="root">\s*<header>/)
  })

  it('says where to write between the marks that keep Cloudflare from hiding the address behind a script', () => {
    expect(html).toMatch(/<!--email_off-->.+<!--\/email_off-->/)
  })
})

describe('where the pages answer', () => {
  it('is in front of no function, so nobody is asked to sign in', () => {
    const atRoot = readdirSync(join(ROOT, 'functions')).filter((name) => name !== '_shared')
    expect(atRoot.sort()).toEqual(['.well-known', 'api'])
  })

  it('is not covered by a redirect to the app', () => {
    const from = read('public/_redirects')
      .split('\n')
      .filter(Boolean)
      .map((line) => line.split(/\s+/)[0])
    expect(from).toEqual(['/access/*'])
  })
})

/** The colour variables set in a block of a stylesheet. */
const colours = (block: string) =>
  Object.fromEntries([...block.matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6})/gi)].map(([, name, value]) => [name, value]))
const [lightBlock, darkBlock] = css.split('@media screen and (prefers-color-scheme: dark)')
const light = colours(lightBlock)
const dark = colours(darkBlock)

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const c = parseInt(hex.slice(at, at + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(
  a: string,
  b: string,
): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (high + 0.05) / (low + 0.05)
}

describe('how the pages look', () => {
  it('is in the font of the app, from a copy that is the same file', () => {
    const original = join(ROOT, 'node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2')
    expect(readFileSync(join(ROOT, 'public/pages/manrope-latin.woff2')).equals(readFileSync(original))).toBe(true)
  })

  const drawn = (page: Record<string, string>) =>
    ['--bg', '--text', '--muted', '--border', '--accent'].map((name) => page[name])

  it('is in the colours of the shared light theme, in light', () => {
    const app = colours(read('node_modules/folio-shell/src/theme/tokens.css').split('@media')[0])
    const from = ['--color-bg', '--color-text', '--color-text-muted', '--color-border', '--color-accent']
    expect(drawn(light)).toEqual(from.map((name) => app[name]))
  })

  it('is in the colours of the app’s page, in dark, and tells the browser the same', () => {
    const app = colours(read('src/ui/theme.css').split("html[data-exp-theme='dark'] {")[1].split('}')[0])
    const from = ['--exp-page', '--color-text', '--color-text-muted', '--exp-page-line', '--color-accent']
    expect(drawn(dark)).toEqual(from.map((name) => app[name]))
    for (const { html, path } of pages)
      expect(html, path).toContain(
        `<meta name="theme-color" content="${app['--exp-page']}" media="(prefers-color-scheme: dark)" />`,
      )
  })

  it.each([
    ['light', light],
    ['dark', dark],
  ])('can be read in %s', (_, theme) => {
    for (const ink of ['--text', '--muted', '--accent'])
      expect(contrast(theme[ink], theme['--bg']), ink).toBeGreaterThanOrEqual(4.5)
    expect(contrast(theme['--text'], theme['--open'])).toBeGreaterThanOrEqual(4.5)
  })
})
