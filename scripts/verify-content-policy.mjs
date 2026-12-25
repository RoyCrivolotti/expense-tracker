#!/usr/bin/env node
/**
 * Playwright check of the Content-Security-Policy in Chromium and WebKit, against the production build in `dist` (run
 * `npm run build` first), served with the build's own headers (`offlineStart/site.mjs`).
 *
 * Two halves. What the policy is for: a script, a request or a form somebody managed to put in the page gets nowhere,
 * from the network and from the copy the service worker answers with. And what it must not touch: every screen, receipts
 * chosen, sent and shown, and each way to take a file out of the app, with nothing refused. `contentPolicyGuard.mjs` reads
 * the text of the policy; only a browser shows what it does.
 *
 * ENGINES=chromium,webkit (default), DIST=<build directory> (default `dist`), ONLY=<parts of scenario function names,
 * comma-separated>. Exits 1 and says what was observed if anything fails.
 */
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, webkit } from 'playwright'
import sharp from 'sharp'
import { tsImport } from 'tsx/esm/api'
import { OWNER, demoDataset } from './offlineStart/dataset.mjs'
import { serveLedgerParts } from './offlineStart/ledgerApi.mjs'
import { startSite } from './offlineStart/site.mjs'
import { SETS } from './verifyReviewCardData.mjs'

const { serveHeaders } = await tsImport('#src/domain/data/receiptRules.ts', import.meta.url)

const DIST = process.env.DIST ?? join(import.meta.dirname, '..', 'dist')
const ENGINES = (process.env.ENGINES ?? 'chromium,webkit').split(',')
const ONLY = (process.env.ONLY ?? '').toLowerCase().split(',').filter(Boolean)
const SHOWN_MS = 15_000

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

/** What pages, contexts and the browser went through in the scenario that is running, told when it does not get to its end. */
const events = []
const started = Date.now()
const note = (what) => void events.push(`${((Date.now() - started) / 1000).toFixed(2)} s ${what}`)

/** Tells a page that was closed from one that crashed, and both from a browser that is gone. */
function listen(context) {
  context.on('close', () => note('the context closed'))
  context.on('page', (page) => {
    note('a page opened')
    page.on('crash', () => note(`a page crashed: ${page.url()}`))
    page.on('close', () => note(`a page closed: ${page.url()}`))
    page.on('pageerror', (error) => note(`an error in the page: ${error.message}`))
  })
  context.on('console', (message) => note(`console ${message.type()}: ${message.text()}`))
}

async function until(
  condition,
  ms = SHOWN_MS,
) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await condition()) return true
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return false
}

const PHOTO = await sharp({ create: { width: 1600, height: 1200, channels: 3, background: '#3a7d5c' } })
  .png()
  .toBuffer()
const PDF = Buffer.from('%PDF-1.4\n%%EOF')

/** The demo ledger with a flagged payment that has a photo and a PDF, so that there is a report with receipts. */
function ledgerWithReceipts() {
  const dataset = demoDataset(new Date())
  const receipt = {
    transactionId: 2,
    byteSize: 1000,
    createdAt: new Date().toISOString(),
  }
  return {
    ...dataset,
    flags: [{ id: 1, name: 'Work trip', color: '#3a7d5c', reimbursable: true, sortOrder: 0, active: true }],
    transactions: dataset.transactions.map((row) => (row.id === 2 ? { ...row, flagId: 1 } : row)),
    attachments: [
      {
        ...receipt,
        id: 71,
        contentType: 'image/png',
        originalName: 'lunch.png',
        width: 1600,
        height: 1200,
        hasThumb: true,
      },
      { ...receipt, id: 72, contentType: 'application/pdf', originalName: 'invoice.pdf', hasThumb: false },
    ],
  }
}

/** A signed-in person's app, and what the browser says in its console about the policy. */
async function open(
  browser,
  { worker = false } = {},
) {
  const site = await startSite({ root: DIST })
  site.state.api.set('/api/access/status', { status: 'allowed', email: OWNER })
  const ledger = ledgerWithReceipts()
  // Every transaction in one chunk, a line each, as the export route sends them.
  const rows = ledger.transactions.map((row) => `${JSON.stringify(row)}\n`).join('')
  const exported = { 'content-type': 'application/x-ndjson; charset=utf-8', 'x-export-revision': 'r1' }
  site.state.api.set('/api/expenses/export', () => new Response(rows, { headers: exported }))
  const recommendations = SETS.three()
  site.state.api.set('/api/recommendations', { recommendations, next: null, openCount: recommendations.length })
  serveLedgerParts(site, ledger)
  const context = await browser.newContext({
    serviceWorkers: worker ? 'allow' : 'block',
    viewport: { width: 1280, height: 900 },
    acceptDownloads: true,
  })
  listen(context)
  const said = []
  context.on('console', (message) => {
    if (/Content.Security.Policy/i.test(message.text())) said.push(message.text())
  })
  // Files leave by a download here: the share sheet of a device, which WebKit offers, cannot be pressed.
  await context.addInitScript(() => Object.defineProperty(navigator, 'canShare', { value: undefined }))
  const page = await context.newPage()
  page.setDefaultTimeout(SHOWN_MS)
  await page.goto(`${site.origin}/`)
  await page.getByText('Recent activity').waitFor()
  return {
    site,
    context,
    page,
    said,
    close: async () => {
      await context.close()
      await site.close()
    },
  }
}

/** Another site, which must hear nothing from the page. */
async function elsewhere() {
  const heard = []
  const server = createServer((req, res) => {
    heard.push(req.url)
    res.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'text/javascript' })
    res.end('window.ranCode = "from another site"')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${server.address().port}`
  return { origin, heard, close: () => new Promise((resolve) => server.close(resolve)) }
}

/**
 * What code that got into the page would try, each with the directive that stops it. Each is run in the page, and returns
 * whether it got through, or leaves a mark: `window.ranCode`, or a request the other site hears.
 */
const ATTEMPTS = {
  'a script written in the page': [
    'script-src',
    () => {
      const script = document.createElement('script')
      script.textContent = 'window.ranCode = "written in the page"'
      document.head.append(script)
    },
  ],
  'a handler in an attribute': [
    'script-src',
    () => {
      const box = document.createElement('div')
      box.innerHTML = '<button onclick="window.ranCode = \'a handler\'"></button>'
      document.body.append(box)
      box.firstChild.click()
      box.remove()
    },
  ],
  'a javascript: address': [
    'script-src',
    () => {
      const link = document.createElement('a')
      link.href = 'javascript:void(window.ranCode = "an address")'
      document.body.append(link)
      link.click()
      link.remove()
    },
  ],
  'code made out of text': [
    'script-src',
    () =>
      new Promise((resolve) => {
        // Later, since a browser lets what its own tools run do this.
        setTimeout(() => {
          try {
            resolve(eval('true'))
          } catch {
            resolve(false)
          }
        })
      }),
  ],
  'a script from another site': [
    'script-src',
    (origin) => {
      const script = document.createElement('script')
      script.src = `${origin}/script.js`
      document.head.append(script)
    },
  ],
  'a script from a data: address': [
    'script-src',
    () => {
      const script = document.createElement('script')
      script.src = 'data:text/javascript,window.ranCode="data"'
      document.head.append(script)
    },
  ],
  'a worker made from text': [
    'worker-src',
    () =>
      new Promise((resolve) => {
        try {
          const worker = new Worker(URL.createObjectURL(new Blob(['postMessage(1)'])))
          worker.onmessage = () => resolve(true)
          worker.onerror = () => resolve(false)
          setTimeout(() => resolve(false), 1000)
        } catch {
          resolve(false)
        }
      }),
  ],
  'a request to another site': [
    'connect-src',
    (origin) =>
      fetch(`${origin}/fetch`).then(
        () => true,
        () => false,
      ),
  ],
  'a beacon to another site': ['connect-src', (origin) => void navigator.sendBeacon(`${origin}/beacon`, 'x')],
  'a picture from another site': ['img-src', (origin) => void (new Image().src = `${origin}/picture?what=they-know`)],
  'a style from another site': [
    'style-src',
    (origin) => {
      const link = document.createElement('link')
      Object.assign(link, { rel: 'stylesheet', href: `${origin}/style.css` })
      document.head.append(link)
    },
  ],
  'a style written in the page': [
    'style-src',
    () => {
      const style = document.createElement('style')
      style.textContent = 'html { --got-in: 1 }'
      document.head.append(style)
      return getComputedStyle(document.documentElement).getPropertyValue('--got-in') !== ''
    },
  ],
  'a frame of another site': [
    'frame-src',
    (origin) => {
      const frame = document.createElement('iframe')
      frame.src = `${origin}/frame`
      document.body.append(frame)
    },
  ],
  'a form sent to another site': [
    'form-action',
    (origin) => {
      const form = document.createElement('form')
      Object.assign(form, { action: `${origin}/form`, method: 'post', target: '_blank' })
      document.body.append(form)
      form.submit()
      form.remove()
    },
  ],
  'a new base for the page’s addresses': [
    'base-uri',
    (origin) => {
      const base = document.createElement('base')
      base.href = `${origin}/`
      document.head.prepend(base)
      const moved = document.baseURI.startsWith(origin)
      base.remove()
      return moved
    },
  ],
}

/** Each attempt is stopped, by the directive meant for it. The page tells of what it stopped with an event. */
async function tryToGetIn(
  where,
  page,
) {
  const other = await elsewhere()
  try {
    await page.evaluate(() => {
      window.stopped = []
      document.addEventListener('securitypolicyviolation', (event) => window.stopped.push(event.effectiveDirective))
    })
    for (const [what, [directive, attempt]] of Object.entries(ATTEMPTS)) {
      await page.evaluate(() => (window.stopped.length = 0))
      const through = await page.evaluate(attempt, other.origin)
      const stoppedBy = () => page.evaluate(() => window.stopped)
      // `script-src-elem` and its like are the parts of a directive a browser names.
      const stopped = await until(async () => (await stoppedBy()).some((name) => name.startsWith(directive)), 3_000)
      const ran = await page.evaluate(() => window.ranCode)
      check(
        where,
        `${what} is stopped`,
        stopped && through !== true && ran === undefined && other.heard.length === 0,
        `stopped by ${(await stoppedBy()).join() || 'nothing'}; through: ${through}; ran: ${ran}; the other site heard ${other.heard.join() || 'nothing'}`,
      )
      other.heard.length = 0
    }
  } finally {
    await other.close()
  }
}

async function nothingGetsIn(
  browser,
  engine,
) {
  const { site, context, page, close } = await open(browser, { worker: true })
  site.state.expectRefused = () => true
  try {
    await tryToGetIn(`${engine}, from the network`, page)

    await page.evaluate(() => navigator.serviceWorker.ready)
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller))
    await site.takeDown()
    const response = await page.goto(`${site.origin}/`)
    const where = `${engine}, with no network`
    check(where, 'the page is the one the worker kept', response?.fromServiceWorker() === true)
    await page.locator('#root > *').first().waitFor()
    await tryToGetIn(where, page)
    await site.bringUp()

    // Another site cannot put the app in a frame, where a person could be made to press what they do not see.
    const framing = createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end(`<iframe src="${site.origin}/"></iframe>`)
    })
    await new Promise((resolve) => framing.listen(0, '127.0.0.1', resolve))
    const outside = await context.newPage()
    await outside.goto(`http://localhost:${framing.address().port}/`)
    const framed = await Promise.all(
      outside
        .frames()
        .slice(1)
        .map((frame) =>
          frame
            .locator('#root')
            .count()
            .catch(() => 0),
        ),
    )
    check(engine, 'the app does not open in a frame of another site', !framed.includes(1), framed.join())
    framing.close()
  } finally {
    await close()
  }
}

/** A part of the app's side or bottom bar. The Dashboard's button starts with how many payments wait. */
const goTo = (
  page,
  name,
) =>
  page
    .getByRole('button')
    .filter({ hasText: new RegExp(`^\\d*${name}$`) })
    .first()
    .click()

const nothingStopped = (
  where,
  { site, said },
) => {
  const refused = site.state.refused
    .filter((refusal) => !site.state.expectRefused(refusal))
    .map(({ directive, blocked }) => `${directive} ${blocked}`)
  check(
    where,
    'the policy stopped nothing',
    refused.length === 0 && said.length === 0,
    [...refused, ...said].join('; '),
  )
}

async function everyScreen(
  browser,
  engine,
) {
  const app = await open(browser, { worker: true })
  const { page } = app
  try {
    for (const [screen, there] of [
      ['Transactions', page.getByRole('button', { name: 'Filters' })],
      ['Analytics', page.getByRole('tab', { name: 'Overview' })],
      ['Goals', page.getByText('Invested portfolio projection').first()],
      ['Settings', page.getByRole('tab', { name: 'Preferences' })],
    ]) {
      await goTo(page, screen)
      await there.waitFor()
      // By name: pressing one can add or take away others.
      const tabs = (await page.getByRole('tab').allInnerTexts()).filter((name) => !name.includes('\n'))
      for (const tab of tabs) {
        await page.getByRole('tab', { name: tab, exact: true }).first().click()
        await page.waitForLoadState('networkidle')
      }
      check(engine, `${screen} opens, and its tabs (${tabs.join(', ') || 'none'})`, true)
    }
    const drawn = await page.evaluate(() => document.fonts.check('16px Manrope'))
    check(engine, 'the app’s font is there', drawn)
    const icons = await page.evaluate(async () => (await fetch('/manifest.webmanifest')).ok)
    check(engine, 'and its manifest', icons)
    nothingStopped(`${engine}, every screen`, app)
  } finally {
    await app.close()
  }
}

/** Waits until every picture `locator` finds has been drawn, and says how wide each is. */
async function widths(locator) {
  await locator.first().waitFor()
  await until(async () => (await locator.evaluateAll((all) => all.every((img) => img.complete))) === true)
  return locator.evaluateAll((all) => all.map((img) => img.naturalWidth))
}

async function receiptsAndFiles(
  browser,
  engine,
) {
  const app = await open(browser)
  const { page, context } = app
  const sent = []
  // As the server sends them, its own policy for a receipt included.
  const receipt = (
    body,
    type,
    name,
  ) => new Response(body, { headers: serveHeaders(type, name, 'etag') })
  for (const id of [71, 73])
    app.site.state.api.set(`/api/expenses/attachments/${id}`, () => receipt(PHOTO, 'image/png', 'lunch.png'))
  app.site.state.api.set('/api/expenses/attachments/72', () => receipt(PDF, 'application/pdf', 'invoice.pdf'))
  await context.route('**/api/expenses/attachments', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    sent.push(route.request().postDataBuffer()?.toString('latin1') ?? '')
    return route.fulfill({
      json: {
        id: 73,
        transactionId: 2,
        contentType: 'image/jpeg',
        byteSize: 900,
        originalName: 'ticket.png',
        createdAt: new Date().toISOString(),
        hasThumb: true,
      },
    })
  })
  const download = async (
    what,
    press,
    name,
  ) => {
    const [file] = await Promise.all([page.waitForEvent('download'), press()]).catch((error) => [error])
    if (file instanceof Error) return check(engine, `${what} is saved`, false, String(file).split('\n')[0])
    const bytes = readFileSync(await file.path())
    check(engine, `${what} is saved`, name.test(file.suggestedFilename()) && bytes.length > 0, file.suggestedFilename())
    return bytes
  }
  const picked = { name: 'ticket.png', mimeType: 'image/png', buffer: PHOTO }
  try {
    await page.getByRole('button', { name: 'Add transaction', exact: true }).first().click()
    const form = page.getByRole('dialog')
    await form.locator('input[type=file]').first().setInputFiles(picked)
    const [chosen] = await widths(form.locator('img[src^="blob:"]'))
    check(engine, 'a receipt chosen on the add form shows', chosen === 1600, `${chosen}px wide`)
    // The browser writes the page around a picture itself and styles it inline: that may be stopped, on that page alone.
    app.site.state.expectRefused = ({ directive, report }) =>
      /^(style|img)-src/.test(directive) && report['document-uri'].startsWith('blob')
    const link = form.getByRole('link', { name: 'Open ticket.png' })
    // On macOS 26 Playwright's WebKit crashes (a segmentation fault) as it makes a tab for a link with `noreferrer`,
    // whatever the page's policy. There the picture opens in the same tab, where it takes the page's policy just the same.
    const inThisTab = engine === 'webkit'
    if (inThisTab) await link.evaluate((a) => a.removeAttribute('target'))
    const [tab] = await Promise.all([inThisTab ? page : context.waitForEvent('page'), link.click()])
    if (inThisTab) await page.waitForURL(/^blob:/)
    const [opened] = await widths(tab.locator('img'))
    const where = inThisTab ? 'alone in the window' : 'in a tab of its own'
    check(engine, `and opens ${where}`, opened === 1600, `${opened}px wide`)
    const stopped = await tab.evaluate(
      () =>
        new Promise((resolve) => {
          const picture = new Image()
          document.addEventListener('securitypolicyviolation', (event) => {
            if (event.effectiveDirective === 'img-src') resolve(true)
          })
          picture.onload = () => resolve(false)
          picture.src = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=='
        }),
    )
    check(engine, 'under the policy of the page it came from', stopped)
    if (inThisTab) await page.goto(`${app.site.origin}/`)
    else {
      await tab.close()
      await form.getByRole('button', { name: 'Remove ticket.png' }).click()
      await form.getByRole('button', { name: 'Close' }).last().click()
      await form.waitFor({ state: 'detached' })
    }
    app.said.length = 0

    await goTo(page, 'Transactions')
    await page.getByRole('button', { name: 'Filters' }).waitFor()
    // The Flagged sheet names the payment too, but it is closed; the list's row is the one on screen.
    await page.getByText('Corner cafe, saved copy').filter({ visible: true }).click()
    const edit = page.getByRole('dialog').last()
    const [thumb] = await widths(edit.locator('img[src*="variant=thumb"]'))
    check(engine, 'a kept receipt shows small', thumb === 1600, `${thumb}px wide`)
    await edit.locator('input[type=file]').first().setInputFiles(picked)
    const arrived = await until(async () => sent.length > 0)
    check(
      engine,
      'a receipt is sent, made smaller and with its small picture',
      arrived && /name="thumb"/.test(sent[0]) && /image\/jpeg/.test(sent[0]),
      `${sent.length} sent`,
    )
    await edit.getByRole('button', { name: 'View lunch.png' }).click()
    const [full] = await widths(page.getByRole('img', { name: 'lunch.png' }))
    check(engine, 'and one opens large', full === 1600, `${full}px wide`)
    await page.getByRole('button', { name: 'Close' }).last().click()
    await edit.getByRole('button', { name: 'View invoice.pdf' }).click()
    await download('a PDF receipt', () => page.getByRole('link', { name: 'Open the PDF' }).click(), /invoice\.pdf/)
    await page.reload()

    await goTo(page, 'Transactions')
    // The flagged payments sit in a sheet opened from beside the list, each flag in it folded.
    await page.getByRole('button', { name: /^Flagged, / }).click()
    const flagged = page.getByRole('dialog', { name: 'Flagged' })
    await flagged.locator('summary').filter({ hasText: 'Work trip' }).click()
    await flagged.getByRole('button', { name: 'Expense report' }).click()
    await page.getByRole('button', { name: 'Download CSV' }).waitFor()
    const [inReport] = await widths(page.locator('img[alt^="Receipt for"]'))
    check(engine, 'the report shows its receipts', inReport === 1600, `${inReport}px wide`)
    await download('the report as CSV', () => page.getByRole('button', { name: 'Download CSV' }).click(), /\.csv$/)
    const zip = await download(
      'the report’s receipts',
      () => page.getByRole('button', { name: 'Send receipts' }).click(),
      /\.zip$/,
    )
    check(engine, 'with both in it', /lunch|Corner/.test(zip?.toString('latin1') ?? ''), `${zip?.length} bytes`)
    await page.emulateMedia({ media: 'print' })
    const onPaper = await page.locator('img[alt^="Receipt for"]').first().isVisible()
    check(engine, 'and the printed page has its receipts', onPaper)
    if (engine === 'chromium') check(engine, 'and saves as PDF', (await page.pdf()).length > 10_000)
    await page.emulateMedia({ media: null })
    await page.getByRole('button', { name: 'Back', exact: true }).click()

    await goTo(page, 'Settings')
    for (const tab of await page.getByRole('tab').all()) {
      await tab.click()
      if ((await page.getByRole('button', { name: 'Export all transactions to CSV' }).count()) > 0) break
    }
    const exportAll = page.getByRole('button', { name: 'Export all transactions to CSV' })
    await download('every transaction', () => exportAll.click(), /\.csv$/)
    const template = page.getByRole('button', { name: 'Download template' })
    await download('the import template', () => template.click(), /template\.csv$/)
    nothingStopped(`${engine}, receipts and files`, app)
  } finally {
    await app.close()
  }
}

const SCENARIOS = [nothingGetsIn, everyScreen, receiptsAndFiles]

for (const engine of ENGINES) {
  console.log(engine)
  const browser = await { chromium, webkit }[engine].launch()
  browser.on('disconnected', () => note('the browser is gone'))
  try {
    for (const scenario of SCENARIOS) {
      if (ONLY.length > 0 && !ONLY.some((part) => scenario.name.toLowerCase().includes(part))) continue
      events.length = 0
      await scenario(browser, engine).catch((error) => {
        check(engine, `${scenario.name} runs to its end`, false, String(error).split('\n').slice(0, 4).join(' '))
        console.error(
          events
            .slice(-20)
            .map((event) => `       ${event}`)
            .join('\n'),
        )
      })
    }
  } finally {
    await browser.close()
  }
}

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed:\n${failures.map((failure) => `  - ${failure}`).join('\n')}`)
  process.exit(1)
}
console.log('\nevery check passed')
