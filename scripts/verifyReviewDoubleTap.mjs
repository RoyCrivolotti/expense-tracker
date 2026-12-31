/**
 * A double tap in "To review", in a real browser, for `verify-review-card.mjs`, which hands over its own helpers. The
 * first tap puts another save button under the finger: "Add and next" brings up the next payment's, and "Review" low in
 * the full list opens the form over itself. jsdom has no places on the screen, so only this sees the two meet. The
 * page's timers are moved on by hand, so the gap between two taps is the one asked for however busy the machine is.
 */
/** How long after a tap another in the same place is dropped: `DOUBLE_TAP_MS` in `src/ui/capture/doubleTap.ts`. */
const DOUBLE_TAP_MS = 500

/** From a quick double tap to a slow one, in ms. */
const GAPS = [80, 160, 240, 320, 400, DOUBLE_TAP_MS - 20]

const SAVE = /^Add (and next|transaction)/

const middle = ({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 })

/** The card on fourteen payments in doubt, with every save written down and answered at once. */
async function openList(
  { openCard },
  browser,
  viewport,
) {
  const { page, context } = await openCard(browser, viewport, 'doubts', { stepped: true })
  const saves = []
  await context.route('**/api/recommendations/*/submit', (route) => {
    saves.push(route.request().url())
    return route.fulfill({ json: { ...route.request().postDataJSON(), id: 9000 + saves.length } })
  })
  return { page, context, saves }
}

/** Stops the page's timers, a second on, so what the taps before it started is over. The form has loaded by then. */
async function stopTimers(page) {
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)))
}

/** The second tap, `gap` after the first, and what it saved. A save is sent at once, so a short wait shows it. */
async function tapAgain(
  page,
  at,
  gap,
  saves,
) {
  await page.clock.runFor(gap)
  const before = saves.length
  await page.mouse.click(at.x, at.y, { clickCount: gap < DOUBLE_TAP_MS ? 2 : 1 })
  for (let i = 0; i < 25 && saves.length === before; i++) await page.waitForTimeout(20)
  return saves.length - before
}

const underFinger = (
  page,
  at,
) => page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('button')?.textContent ?? '', at)

/** Two taps on "Add and next": the second saves nothing within the double tap, and the next payment after it. */
async function onAddAndNext(
  helpers,
  browser,
  viewport,
  gap,
) {
  const { card, dialog } = helpers
  const { page, context, saves } = await openList(helpers, browser, viewport)
  await card(page)
    .getByRole('button', { name: /^Review / })
    .first()
    .click()
  const save = dialog(page).getByRole('button', { name: SAVE })
  await save.waitFor()
  await stopTimers(page)
  const at = middle(await save.boundingBox())
  await page.mouse.click(at.x, at.y)
  await dialog(page).getByRole('button', { name: 'Add and next (12 left)' }).waitFor()
  const under = await underFinger(page, at)
  const more = await tapAgain(page, at, gap, saves)
  await context.close()
  return { under, more }
}

/** The list moved so that a Review button sits where the form's save button comes up, and where that is. */
async function reviewOverSave(
  { dialog },
  page,
) {
  await page.getByRole('button', { name: /^See all/ }).click()
  const list = page.getByRole('dialog', { name: /^To review/ })
  const pill = list.getByText('Review', { exact: true }).nth(9)
  await pill.click()
  const save = dialog(page).getByRole('button', { name: SAVE })
  await save.waitFor()
  const at = middle(await save.boundingBox())
  await page.keyboard.press('Escape')
  await dialog(page).waitFor({ state: 'detached' })
  await stopTimers(page)
  const { y } = middle(await pill.boundingBox())
  await list.evaluate((el, by) => el.scrollBy(0, by), y - at.y)
  return middle(await pill.boundingBox())
}

/** Two taps on "Review" low in the full list: the second saves nothing within the double tap. */
async function onReview(
  helpers,
  browser,
  viewport,
  gap,
) {
  const { page, context, saves } = await openList(helpers, browser, viewport)
  const at = await reviewOverSave(helpers, page)
  await page.mouse.click(at.x, at.y)
  await helpers.dialog(page).getByRole('button', { name: SAVE }).waitFor()
  const under = await underFinger(page, at)
  const more = await tapAgain(page, at, gap, saves)
  await context.close()
  return { under, more }
}

/** A double tap never saves a payment that only came up under the finger, and a tap after it does. */
export async function checkReviewDoubleTap(
  helpers,
  browser,
  viewport,
) {
  const where = `${viewport.name} double tap`
  for (const [what, twice] of [
    ['"Add and next"', onAddAndNext],
    ['"Review" low in the list', onReview],
  ]) {
    for (const gap of GAPS) {
      const { under, more } = await twice(helpers, browser, viewport, gap)
      helpers.check(where, `${what}, ${gap}ms apart: a save button is under the finger`, SAVE.test(under), under)
      helpers.check(where, `${what}, ${gap}ms apart: the second tap saves nothing`, more === 0, `${more} saved`)
    }
    const { more } = await twice(helpers, browser, viewport, DOUBLE_TAP_MS)
    helpers.check(where, `${what}: a tap ${DOUBLE_TAP_MS}ms after the first is taken`, more === 1, `${more} saved`)
  }
}
