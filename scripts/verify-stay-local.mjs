#!/usr/bin/env node
/**
 * Playwright check, in Chromium and WebKit, of the guard that keeps a check's browser on the local server
 * (`stayLocal.mjs`). Every way out of a frame and of a window the page opened is tried: nothing may be asked for
 * elsewhere, and the guard must say what was tried, since a check reads that to know a link was the one it expects.
 *
 * Each is tried with a web address and with an app's own. Both are made up: no site has the name and no app has claimed
 * the scheme, so nothing opens on this computer even where the guard fails.
 *
 * ENGINES=chromium,webkit (default), ONLY=window for the routes whose name holds that. Exits 1 and says what was observed
 * if anything fails.
 */
import { createServer } from 'node:http'
import { chromium, webkit } from 'playwright'
import { isLocal, leaving, stayLocal } from './stayLocal.mjs'

const ENGINES = (process.env.ENGINES ?? 'chromium,webkit').split(',')
const ONLY = process.env.ONLY ?? ''
const AWAY = ['https://nowhere.invalid/x', 'keel-nobody://x']
const SHOWN_MS = 5_000
/** Longer than a stopped page takes to ask for what it was sent to. */
const ASKED_MS = 300

const linkTo = (away) => `<a href="${away}">Away</a>`

/** A server on this computer: a page with nothing on it, and one with a link out and a form sent out. */
async function startPages() {
  let away = ''
  const server = createServer((request, response) => {
    response.setHeader('content-type', 'text/html')
    const pages = {
      '/links': `<body>${linkTo(away)}<form action="${away}"></form>`,
      '/frame-away': `<body><iframe src="${away}"></iframe>`,
    }
    response.end(pages[request.url] ?? '<body>Nothing here')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  return {
    origin: `http://127.0.0.1:${port}`,
    /** The same server as another site, so a frame from it is a stranger to the page. */
    other: `http://localhost:${port}`,
    lead: (to) => (away = to),
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

const addFrame = (
  page,
  attributes,
) =>
  page.evaluate((attributes) => {
    const frame = document.createElement('iframe')
    for (const [name, value] of Object.entries(attributes)) frame.setAttribute(name, value)
    document.body.append(frame)
  }, attributes)

const pressIn = (place) => place.locator('a').click({ timeout: SHOWN_MS, noWaitAfter: true })
const pressInFrame = (page) => pressIn(page.frameLocator('iframe'))

async function popupOf(
  page,
  open,
  ...args
) {
  const [popup] = await Promise.all([page.waitForEvent('popup', { timeout: SHOWN_MS }), page.evaluate(open, ...args)])
  return popup
}

/** The frame, once the page it was given has come. */
async function framedLinks(
  page,
  from,
) {
  await addFrame(page, { src: `${from}/links` })
  await page.frameLocator('iframe').locator('a').waitFor({ timeout: SHOWN_MS })
  return page.frames().find((frame) => frame !== page.mainFrame())
}

/** A way out: its name, how the guard must name it (a link pressed, or another way), and how it is tried. */
const ROUTES = [
  [
    'a link in a frame written in the page',
    'stopped',
    async (
      page,
      away,
    ) => {
      await addFrame(page, { srcdoc: linkTo(away) })
      await pressInFrame(page)
    },
  ],
  [
    "a link in a frame of the app's own",
    'stopped',
    async (
      page,
      _,
      { origin },
    ) => {
      await framedLinks(page, origin)
      await pressInFrame(page)
    },
  ],
  [
    'a link in a frame from another site',
    'stopped',
    async (
      page,
      _,
      { other },
    ) => {
      await framedLinks(page, other)
      await pressInFrame(page)
    },
  ],
  [
    'a link in a blank frame a script wrote',
    'stopped',
    async (
      page,
      away,
    ) => {
      await addFrame(page, {})
      await page.evaluate((link) => {
        const { contentDocument } = document.querySelector('iframe')
        contentDocument.write(link)
        contentDocument.close()
      }, linkTo(away))
      await pressInFrame(page)
    },
  ],
  [
    'a link in a frame that runs no scripts',
    'left',
    async (
      page,
      away,
    ) => {
      await addFrame(page, { sandbox: '', srcdoc: linkTo(away) })
      await pressInFrame(page)
    },
  ],
  [
    'a form sent in a frame',
    'left',
    async (
      page,
      _,
      { origin },
    ) => {
      const frame = await framedLinks(page, origin)
      await frame.evaluate(() => document.querySelector('form').submit())
    },
  ],
  [
    'a frame that sends itself away',
    'left',
    async (
      page,
      away,
      { origin },
    ) => {
      const frame = await framedLinks(page, origin)
      await frame.evaluate((to) => window.location.assign(to), away)
    },
  ],
  [
    'a frame given the address',
    'left',
    (
      page,
      away,
    ) => addFrame(page, { src: away }),
  ],
  [
    'a frame given the address later',
    'left',
    async (
      page,
      away,
      { origin },
    ) => {
      await framedLinks(page, origin)
      await page.evaluate((to) => (document.querySelector('iframe').src = to), away)
    },
  ],
  [
    'a frame with the address in a page as it comes',
    'left',
    (
      page,
      _,
      { origin },
    ) => page.goto(`${origin}/frame-away`),
  ],
  [
    'a link in a window opened by a link',
    'stopped',
    async (
      page,
      _,
      { origin },
    ) => {
      const popup = await popupOf(
        page,
        (to) => {
          document.body.innerHTML = `<a href="${to}" target="_blank">Open</a>`
          document.querySelector('a').click()
        },
        `${origin}/links`,
      )
      await pressIn(popup)
    },
  ],
  [
    'a link in a window opened by a script',
    'stopped',
    async (
      page,
      _,
      { origin },
    ) => pressIn(await popupOf(page, (to) => void window.open(to), `${origin}/links`)),
  ],
  [
    'a link in a window that does not know who opened it',
    'stopped',
    async (
      page,
      _,
      { origin },
    ) => pressIn(await popupOf(page, (to) => void window.open(to, '_blank', 'noopener'), `${origin}/links`)),
  ],
  [
    'a link in a blank window a script wrote',
    'stopped',
    async (
      page,
      away,
    ) => {
      const popup = await popupOf(
        page,
        (link) => {
          const opened = window.open()
          opened.document.write(link)
          opened.document.close()
        },
        linkTo(away),
      )
      await pressIn(popup)
    },
  ],
  [
    'a link a script presses in a window it closes at once',
    'stopped',
    (
      page,
      away,
    ) =>
      page.evaluate((link) => {
        const opened = window.open()
        opened.document.body.innerHTML = link
        opened.document.querySelector('a').click()
        opened.close()
      }, linkTo(away)),
  ],
  [
    'a blank window sent away',
    'left',
    (
      page,
      away,
    ) =>
      popupOf(
        page,
        (to) => {
          const opened = window.open()
          opened.location = to
        },
        away,
      ),
  ],
  [
    'a window sent away before its page has come',
    'left',
    (
      page,
      away,
      { origin },
    ) =>
      popupOf(
        page,
        ([from, to]) => {
          const opened = window.open(from)
          opened.location.href = to
        },
        [`${origin}/links`, away],
      ),
  ],
  [
    'a form sent in a window',
    'left',
    async (
      page,
      _,
      { origin },
    ) => {
      const popup = await popupOf(page, (to) => void window.open(to), `${origin}/links`)
      await popup.locator('a').waitFor({ timeout: SHOWN_MS })
      await popup.evaluate(() => document.querySelector('form').submit())
    },
  ],
  [
    'a link in a frame in a window',
    'stopped',
    async (
      page,
      away,
      { origin },
    ) => {
      const popup = await popupOf(page, (to) => void window.open(to), `${origin}/`)
      await popup.getByText('Nothing here').waitFor({ timeout: SHOWN_MS })
      await addFrame(popup, { srcdoc: linkTo(away) })
      await pressInFrame(popup)
    },
  ],
]

const failures = []

/** `detail` is only read when the check fails, and says what was observed instead. */
function check(
  where,
  what,
  ok,
  detail,
) {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${where}: ${what}${ok ? '' : ` (${detail})`}`)
  if (!ok) failures.push(`${where}: ${what} (${detail})`)
}

/** The policy that stops a frame's address names the site, or the app's scheme, and not the rest of it; or says so. */
const named = (away) => [away, new URL(away).origin, new URL(away).protocol.slice(0, -1), 'an address in a frame']

/** A page with the guard, and every request that got past it. */
async function guarded(
  browser,
  pages,
  act,
) {
  const context = await browser.newContext()
  const asked = []
  context.on('request', (request) => {
    if (!isLocal(request.url())) asked.push(request.url())
  })
  try {
    await stayLocal(context)
    const page = await context.newPage()
    await page.goto(`${pages.origin}/`)
    await act(page, asked)
  } finally {
    await context.close()
  }
}

/** Each way out is stopped before anything is asked for, and the page's guard says which address it was. */
async function everyWayOut(
  browser,
  engine,
  pages,
) {
  for (const away of AWAY)
    for (const [name, kind, leave] of ROUTES.filter(([route]) => route.includes(ONLY))) {
      const where = `${engine}, ${name}, to ${away}`
      pages.lead(away)
      await guarded(browser, pages, async (page, asked) => {
        await leave(page, away, pages)
        await page.waitForTimeout(ASKED_MS)
        const noted = await leaving(page)
        const others = noted[kind === 'left' ? 'stopped' : 'left']
        check(
          where,
          'goes nowhere, and is told of',
          asked.length === 0 && others.length === 0 && noted[kind].length === 1 && named(away).includes(noted[kind][0]),
          `asked for ${asked.join() || 'nothing'}, told of ${JSON.stringify(noted)}`,
        )
      }).catch((error) => check(where, 'runs to its end', false, String(error).split('\n')[0]))
    }
}

/** What stays here works as it did: frames, and a window whose opener is given a stand-in for it. */
async function whatStaysWorks(
  browser,
  engine,
  pages,
) {
  await guarded(browser, pages, async (page) => {
    for (const from of [pages.origin, pages.other]) {
      await framedLinks(page, from)
      await page.evaluate(() => document.querySelector('iframe').remove())
    }
    check(engine, 'a frame of this server shows', true)
    const popup = await popupOf(page, () => {
      const opened = window.open()
      opened.document.title = 'Mine'
      opened.mark = 1
      const same = opened.document.title === 'Mine' && opened.mark === 1 && opened.location.href === 'about:blank'
      window.same = same && !opened.closed && new opened.Event('x') instanceof opened.Event
      window.opened = opened
    })
    check(engine, 'a blank window can be read and written', await page.evaluate(() => window.same), 'it differed')
    await page.evaluate((to) => window.opened.location.replace(to), `${pages.origin}/links`)
    await popup.locator('a').waitFor({ timeout: SHOWN_MS })
    await Promise.all([popup.waitForEvent('close', { timeout: SHOWN_MS }), page.evaluate(() => window.opened.close())])
    const noted = await leaving(page)
    check(
      engine,
      'it can be sent to a page here and closed, and nothing is told of',
      noted.stopped.length + noted.left.length === 0,
      JSON.stringify(noted),
    )
  })
}

const pages = await startPages()
for (const engine of ENGINES) {
  console.log(engine)
  const browser = await { chromium, webkit }[engine].launch()
  try {
    for (const scenario of [everyWayOut, whatStaysWorks])
      await scenario(browser, engine, pages).catch((error) =>
        check(engine, `${scenario.name} runs to its end`, false, String(error).split('\n')[0]),
      )
  } finally {
    await browser.close()
  }
}
await pages.close()

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed:\n${failures.map((failure) => `  - ${failure}`).join('\n')}`)
  process.exit(1)
}
console.log('\nevery check passed')
