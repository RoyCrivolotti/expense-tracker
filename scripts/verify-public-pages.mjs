#!/usr/bin/env node
/**
 * Playwright check of the public pages (docs/PUBLIC-PAGES.md) in Chromium and WebKit, against the production build in
 * `dist` (run `npm run build` first), served as Cloudflare Pages does (`offlineStart/site.mjs`).
 *
 * They open for someone who is not signed in, with scripts off; the app's service worker, once installed, never answers in
 * their place; and they can be read on the narrowest phone, in a wide font and with text twice as large.
 *
 * ENGINES=chromium,webkit (default), DIST=<build directory> (default `dist`), SHOTS=<directory> to save a picture of each
 * page in each look. Exits 1 and says what was observed if anything fails.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, webkit } from 'playwright'
import { startSite } from './offlineStart/site.mjs'
import { PUBLIC_PAGES } from './publicPageMarks.mjs'

const DIST = process.env.DIST ?? join(import.meta.dirname, '..', 'dist')
const ENGINES = (process.env.ENGINES ?? 'chromium,webkit').split(',')
const SHOTS = process.env.SHOTS
const PAGES = PUBLIC_PAGES.map(({ path, heading }) => [path, heading])
/** Longer than the worker waits for the network before it answers with the app (`NAVIGATION_ANSWER_SECONDS`). */
const SLOW_MS = 5_000

/** The page's colour in light and in dark, as `getComputedStyle` gives it. `npm run theme:dark-page` writes the dark one. */
const GROUND = Object.fromEntries(
  readFileSync(join(import.meta.dirname, '../public/pages/page.css'), 'utf8')
    .split('@media screen and (prefers-color-scheme: dark)')
    .map((block, at) => {
      const [, ...channels] = /--bg: #(..)(..)(..);/.exec(block)
      return [['light', 'dark'][at], `rgb(${channels.map((hex) => parseInt(hex, 16)).join(', ')})`]
    }),
)

const failures = []

/** `detail` is only read when the check fails, and says what was observed instead. */
function check(
  where,
  what,
  ok,
  detail = '',
) {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${where}: ${what}${ok ? '' : ` (${detail})`}`)
  if (!ok) failures.push(`${where}: ${what} (${detail})`)
}

/** Someone with no session, whose browser runs no script. */
async function openWithoutAnything(
  browser,
  engine,
) {
  const site = await startSite({ root: DIST })
  const context = await browser.newContext({ javaScriptEnabled: false })
  try {
    const page = await context.newPage()
    for (const [path, title] of PAGES) {
      site.state.requests.length = 0
      const response = await page.goto(`${site.origin}${path}`, { waitUntil: 'networkidle' })
      const heading = await page.locator('h1').innerText()
      check(engine, `${path} is its own page`, response.status() === 200 && heading === title, heading)
      const asked = site.state.requests.map((request) => request.path)
      const foreign = asked.filter((asking) => asking !== path && !/^\/(pages\/|favicon)/.test(asking))
      check(engine, `${path} asks for nothing but itself`, foreign.length === 0, foreign.join(', '))
      check(engine, `${path} comes in the app's font`, asked.includes('/pages/manrope-latin.woff2'), asked.join(', '))
      await page.goto(`${site.origin}${path}.html`)
      check(engine, `${path}.html goes to ${path}`, new URL(page.url()).pathname === path, page.url())
    }
    await page.locator('footer a[href="/privacy"]').click()
    await page.waitForURL(`${site.origin}/privacy`)
    check(engine, 'the links at the foot work', (await page.locator('h1').innerText()) === 'Privacy policy')
    const app = readFileSync(join(DIST, 'index.html'), 'utf8')
    for (const path of ['/privac', '/privacy/x', '/nothing-here', '/pages/nothing.css']) {
      const answer = await context.request.get(`${site.origin}${path}`)
      check(engine, `${path}, which is no page, still answers with the app`, (await answer.text()) === app)
    }
  } finally {
    await context.close()
    await site.close()
  }
}

/** Someone who has opened the app, so that its worker is there and sees every page they go to. */
async function openBesideTheWorker(
  browser,
  engine,
) {
  const site = await startSite({ root: DIST })
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    await page.goto(`${site.origin}/`)
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined))
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
    const kept = await page.evaluate(async () => {
      const caches = await Promise.all((await window.caches.keys()).map((name) => window.caches.open(name)))
      const requests = (await Promise.all(caches.map((cache) => cache.keys()))).flat()
      return requests.map((request) => new URL(request.url).pathname)
    })
    const pages = kept.filter((path) => path.startsWith('/pages/') || PAGES.some(([page]) => path.startsWith(page)))
    check(engine, 'the worker keeps the app', kept.includes('/index.html'), kept.join(', '))
    check(engine, 'and no copy of a public page', pages.length === 0, pages.join(', '))
    for (const [path, title] of PAGES) {
      const quicken = site.slow(path, SLOW_MS)
      await page.goto(`${site.origin}${path}`)
      quicken()
      const heading = await page.locator('h1').first().innerText()
      check(engine, `${path} is waited for on a slow connection, worker or not`, heading === title, heading)
    }
    await page.getByRole('link', { name: 'Open Keel' }).click()
    await page.waitForURL(`${site.origin}/`)
    await site.takeDown()
    const elsewhere = await context.newPage()
    await elsewhere.goto(`${site.origin}/nothing-here`)
    const opened = await elsewhere.title()
    check(engine, 'with no network the worker does answer for the app', opened === 'Keel', opened)
    for (const [path] of PAGES) {
      const failed = await elsewhere.goto(`${site.origin}${path}`).then(
        async () => `it opened "${await elsewhere.title()}"`,
        () => null,
      )
      check(engine, `and never for ${path}`, failed === null, failed ?? '')
    }
  } finally {
    await context.close()
    await site.close()
  }
}

const SIZES = [
  ['320', { width: 320, height: 568 }],
  ['375', { width: 375, height: 812 }],
  ['1280', { width: 1280, height: 900 }],
]
/** A runner's own font can be wider than a Mac's, and so can a person's: these stand in for both. */
const WIDE = 'Verdana, "DejaVu Sans", sans-serif'

/** What is cut or pushes the page sideways. Text is measured by its own boxes, since a block is as wide as the page. */
const beyondTheEdge = () => {
  const width = document.documentElement.clientWidth
  const out = []
  if (document.documentElement.scrollWidth > width)
    out.push(`the page is ${document.documentElement.scrollWidth}px wide`)
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  while (texts.nextNode()) {
    const range = document.createRange()
    range.selectNodeContents(texts.currentNode)
    for (const box of range.getClientRects())
      if (box.right > width + 0.5 || box.left < -0.5) out.push(texts.currentNode.data.trim().slice(0, 40))
  }
  return out
}

async function read(
  browser,
  engine,
) {
  const site = await startSite({ root: DIST })
  // To take a picture in WebKit Playwright writes a style into the page, which the page's policy refuses.
  if (SHOTS) site.state.expectRefused = ({ directive }) => directive.startsWith('style-src')
  try {
    for (const [size, viewport] of SIZES) {
      for (const colorScheme of ['light', 'dark']) {
        const context = await browser.newContext({
          viewport,
          colorScheme,
          deviceScaleFactor: 2,
          serviceWorkers: 'block',
        })
        const page = await context.newPage()
        for (const [path] of PAGES) {
          const where = `${engine}, ${path} at ${size}px, ${colorScheme}`
          await page.goto(`${site.origin}${path}`)
          await page.evaluate(() => document.fonts.ready.then(() => undefined))
          if (SHOTS) {
            const shot = `${engine}-${path.slice(1)}-${size}-${colorScheme}`
            await page.screenshot({ path: join(SHOTS, `${shot}.png`) })
            await page.screenshot({ path: join(SHOTS, `${shot}-full.png`), fullPage: true })
          }
          const ground = await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)
          check(where, 'has the colours the device asks for', ground === GROUND[colorScheme], ground)
          await page.emulateMedia({ media: 'print' })
          const printed = await page.evaluate(() => [
            getComputedStyle(document.body).color,
            getComputedStyle(document.documentElement).backgroundColor,
          ])
          await page.emulateMedia({ media: null })
          const inLight = printed.join(' on ') === `rgb(26, 26, 26) on ${GROUND.light}`
          check(where, 'prints in dark ink', inLight, printed.join(' on '))
          const looks = [
            ['as it is', {}],
            ['in a wide font', { family: WIDE }],
            ['in a wide font, twice as large', { family: WIDE, size: '200%' }],
          ]
          for (const [look, { family = '', size: text = '' }] of looks) {
            // Through the style object, which the page's policy leaves alone.
            await page.evaluate(
              ([font, large]) => {
                document.body.style.fontFamily = font
                document.documentElement.style.fontSize = large
              },
              [family, text],
            )
            const out = await page.evaluate(beyondTheEdge)
            check(where, `fits ${look}`, out.length === 0, out.slice(0, 5).join(' | '))
          }
        }
        await context.close()
      }
    }
  } finally {
    await site.close()
  }
}

for (const engine of ENGINES) {
  console.log(engine)
  const browser = await { chromium, webkit }[engine].launch()
  try {
    for (const scenario of [openWithoutAnything, openBesideTheWorker, read])
      await scenario(browser, engine).catch((error) =>
        check(engine, `${scenario.name} runs to its end`, false, String(error).split('\n').slice(0, 4).join(' ')),
      )
  } finally {
    await browser.close()
  }
}

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed:\n${failures.map((failure) => `  - ${failure}`).join('\n')}`)
  process.exit(1)
}
console.log('\nevery check passed')
