/**
 * Two decisions held at once, in a real browser, for `verify-review-card.mjs`, which hands over its own helpers: what is
 * sent and when, and where the Undo messages sit. The page's timers are moved on by hand, so nothing here waits or
 * depends on how fast the machine is.
 */
import { addHelpers, follow } from './verifyReviewFold.mjs'

const UNDO_MS = 10000
const undos = (page) => page.getByRole('button', { name: /^Undo: / })

/** Answers every decision, and writes down which payment each was about, in the order they came. */
async function recordSends(context) {
  const sends = []
  await context.route(/\/api\/recommendations\/[^/?]+\/[^/?]+$/, (route) => {
    sends.push(route.request().url().split('/').pop())
    // A save is answered with the row it was sent, which the app then shows.
    return route.fulfill({ json: { ...route.request().postDataJSON(), id: 9000, ok: true } })
  })
  return sends
}

/**
 * The card of a set with two payments to add, a pair, and the page's timers stopped. `counted` notes the sends at a server
 * and not in the browser (`openCard`).
 */
async function openStepped(
  { openCard, card },
  browser,
  viewport,
  counted = false,
) {
  const { page, context, server } = await openCard(browser, viewport, 'undo', { stepped: true, counted })
  const sends = server?.decisions ?? (await recordSends(context))
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)))
  const add = () => card(page).getByRole('button', { name: /^Add / }).first().click()
  const same = () =>
    page
      .getByRole('button', { name: /^Yes, same/ })
      .first()
      .click()
  const mark = () =>
    page
      .getByRole('button', { name: /^Mark / })
      .first()
      .click()
  const run = async (ms) => {
    await page.clock.runFor(ms)
    // The answers come from this process, so they are through once the page has answered one more call.
    await page.waitForFunction(() => true)
  }
  return { page, context, server, sends, add, same, mark, run }
}

/** Waits for the sends to be as many as wanted, which a request needs a moment for, and says what they were. */
async function settled(
  page,
  sends,
  count,
) {
  for (let i = 0; i < 100 && sends.length < count; i++) await page.waitForTimeout(20)
  return sends.join(', ')
}

/** Each decision is sent ten seconds after it was made, a third sends the first at once, and Undo takes what it should. */
export async function checkUndoOrder(
  helpers,
  browser,
  viewport,
) {
  const { check } = helpers
  const where = `${viewport.name} undo`
  {
    const { page, context, sends, add, same, mark, run } = await openStepped(helpers, browser, viewport)
    await same()
    await run(4000)
    await add()
    check(where, 'two decisions can be undone', (await undos(page).count()) === 2)
    await run(UNDO_MS - 4001)
    check(where, 'nothing is sent before its ten seconds are over', sends.length === 0, sends.join(', '))
    await run(1)
    let seen = await settled(page, sends, 1)
    check(where, 'the first is sent alone when its time is over', seen === 'same', seen)
    await add()
    await mark()
    seen = await settled(page, sends, 2)
    check(where, 'a third decision sends the oldest at once', seen === 'same, submit', seen)
    check(where, 'and the two after it can still be undone', (await undos(page).count()) === 2)
    await run(UNDO_MS)
    seen = await settled(page, sends, 4)
    check(where, 'all are sent once, oldest first', seen === 'same, submit, submit, card-bill', seen)
    await context.close()
  }
  for (const [what, next, left, wanted] of [
    ['about another payment leaves the second', 'mark', 1, 'card-bill'],
    ['about the same bill takes the second', 'add', 0, ''],
  ]) {
    const { page, context, sends, run, ...press } = await openStepped(helpers, browser, viewport)
    await press.same()
    // The charge takes the notice's name, and stands first on the card.
    await press[next]()
    await undos(page).first().click()
    check(where, `undoing the first ${what}`, (await undos(page).count()) === left, `${await undos(page).count()} left`)
    await run(UNDO_MS)
    const seen = await settled(page, sends, left)
    check(where, `undoing the first ${what}: what is sent`, seen === wanted, seen)
    await context.close()
  }
}

/**
 * Closing the page with two held sends both. They are counted where they arrive, since the page is gone by then, and in
 * any order: each has a connection of its own, and either can be the quicker. `usePendingAction.test.tsx` has the order
 * they start in.
 */
export async function checkUndoLeave(
  helpers,
  browser,
  viewport,
) {
  const where = `${viewport.name} undo`
  const { page, context, server, sends, same, mark } = await openStepped(helpers, browser, viewport, true)
  await same()
  await mark()
  await page.goto('about:blank')
  await settled(page, sends, 2)
  const seen = [...sends].sort().join(', ')
  helpers.check(where, 'closing the page sends both', seen === 'card-bill, same', seen || 'none')
  await context.close()
  await server.close()
}

/**
 * What makes the older message taller or shorter than usual before it shrinks to one line: a first line that wraps, as a
 * long name or a wide font makes it, and a message that has one line only.
 */
const OLDER = [
  { what: 'the older message' },
  {
    what: 'an older message whose first line wraps',
    css: '[role="status"] * { font-family: Verdana, "DejaVu Sans", sans-serif !important; letter-spacing: 0.06em }',
  },
  { what: 'an older message of one line', css: '[class*="_rest_"] { display: none }' },
]

/** The message that was there slides up as a new one comes in under it, and back down after an Undo. */
export async function checkUndoPush(
  { check, openCard, card, px },
  browser,
  viewport,
) {
  for (const { what, css } of OLDER) {
    const where = `${viewport.name} undo`
    const { page, context } = await openCard(browser, viewport, 'five', { motion: 'no-preference' })
    await recordSends(context)
    await addHelpers(page)
    if (css) await page.addStyleTag({ content: css })
    const add = () => card(page).getByRole('button', { name: /^Add / }).first()
    await add().click()
    await page.waitForFunction(() => document.getAnimations().length === 0)
    const older = page.getByRole('status').first()
    const { before, at, after } = await follow(page, add(), older)
    // It loses its details on the way, so it does not move at the same pace throughout.
    const tops = [before, ...at].map((place) => place.y)
    const up = tops.slice(2).every((y, i) => y < tops[i + 1])
    const ends = Math.abs(tops[1] - before.y) <= 1.5 && Math.abs(tops.at(-1) - after.y) <= 1.5
    check(where, `${what} slides up from where it was`, up && ends, tops.map(px).join(', '))
    if (!css) await checkDoubleTap({ check }, where, page)
    await context.close()
  }
}

/** The second half of a double tap on Undo lands on no other button while the messages move. */
async function checkDoubleTap(
  { check },
  where,
  page,
) {
  const under = await page.evaluate(
    async ([button, stops]) => {
      const { x, y, width, height } = button.getBoundingClientRect()
      await window.pressNow(button)
      const moving = window.foldAnimations()
      moving.forEach((a) => a.pause())
      const hit = stops.slice(0, -1).map((share) => {
        moving.forEach((a) => (a.currentTime = share * a.effect.getComputedTiming().duration))
        const at = document.elementFromPoint(x + width / 2, y + height / 2)
        return at.closest('button')?.textContent ?? ''
      })
      moving.forEach((a) => a.play())
      return hit
    },
    [await undos(page).last().elementHandle(), [0, 0.25, 0.5, 0.75, 1]],
  )
  check(
    where,
    'the rest of a double tap on Undo presses nothing',
    under.every((text) => text === ''),
    under.join(', '),
  )
}

/** Two messages cover no button that is pressed next: the last row of the list, or the bar of the review view. */
export async function checkUndoClear(
  { check, openCard, dialog, inView, box, TAP },
  browser,
  viewport,
) {
  const where = `${viewport.name} undo`
  const { page, context } = await openCard(browser, viewport, 'seven')
  await recordSends(context)
  await page.getByRole('button', { name: /^See all/ }).click()
  const list = page.getByRole('dialog', { name: /^To review/ })
  await list
    .getByRole('button', { name: /^Yes, same/ })
    .first()
    .click()
  await list.getByRole('button', { name: /^Add / }).first().click()
  await page.waitForTimeout(300)
  await list.evaluate((el) => el.scrollTo(0, el.scrollHeight))
  await page.waitForTimeout(100)
  const last = await inView(list.getByText('Review', { exact: true }).last())
  check(where, 'the last row of the list can be pressed under two messages', last.ok, last.at)
  const [older, newer] = await Promise.all([0, 1].map((i) => undos(page).nth(i).boundingBox()))
  check(where, 'each Undo has a full tap area', Math.min(older.height, newer.height) >= TAP - 0.5, box(older))
  check(where, 'the two Undos do not overlap', older.y + older.height <= newer.y + 0.5, `${box(older)}, ${box(newer)}`)
  for (const [i, name] of ['older', 'newer'].entries()) {
    const seen = await inView(undos(page).nth(i))
    check(where, `the ${name} Undo is in view`, seen.ok, seen.at)
  }

  await list
    .getByRole('button', { name: /^Review / })
    .first()
    .click()
  for (let i = 0; i < 2; i++) {
    await dialog(page).getByRole('button', { name: "Don't add" }).click()
    await page.waitForTimeout(300)
  }
  check(where, 'two messages are up over the review view', (await undos(page).count()) === 2)
  for (const name of ["Don't add", /^Add (and next|transaction)/]) {
    const seen = await inView(dialog(page).getByRole('button', { name }))
    check(where, `"${name.source ?? name}" is in view under two messages`, seen.ok, seen.at)
  }
  await context.close()
}
