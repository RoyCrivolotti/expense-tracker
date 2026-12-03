/**
 * How a payment leaves the "To review" list and comes back, measured in a real browser for `verify-review-card.mjs`,
 * which hands over its own helpers. jsdom lays nothing out, so the unit tests cannot see that what is under the payment
 * slides instead of jumping, or where a second press lands while it does.
 *
 * Nothing here depends on how fast the machine draws. A press is answered in the same turn of the page, so its
 * animations are stopped before the first frame and set to fixed points by hand.
 */

/** Where the animations are stopped, as a share of their time. */
const STOPS = [0, 0.25, 0.5, 0.75, 1]

/** Puts the two helpers in the page: the animations that last as long as a fold, and a press with its answer drawn. */
export function addHelpers(page) {
  return page.evaluate(() => {
    const fold = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--motion-fold'))
    const lasts = (a) => a.effect.getComputedTiming().duration === fold
    window.foldAnimations = () => document.getAnimations().filter(lasts)
    window.pressNow = async (button) => {
      button?.click()
      // React answers a click before the next task, so no timer and no frame comes in between.
      for (let i = 0; i < 10; i++) await Promise.resolve()
    }
  })
}

/**
 * Presses `target`, and reads where `watched` is at each stop of the fold. Then lets the fold play, for where everything
 * settles and for the longest step a frame took, which is the machine's doing and only printed.
 */
export async function follow(
  page,
  target,
  watched,
) {
  const [press, under] = await Promise.all([target.elementHandle(), watched.elementHandle()])
  return page.evaluate(
    async ([button, el, stops]) => {
      const place = () => {
        const { x, y } = el.getBoundingClientRect()
        return { x, y }
      }
      const before = place()
      await window.pressNow(button)
      const moving = window.foldAnimations()
      const to = (share) => moving.forEach((a) => (a.currentTime = share * a.effect.getComputedTiming().duration))
      moving.forEach((a) => a.pause())
      const at = stops.map((share) => {
        to(share)
        return place()
      })
      to(0)
      moving.forEach((a) => a.play())
      const frames = [place()]
      const started = performance.now()
      const playing = () => window.foldAnimations().length > 0 || document.querySelector('[class*="_leaving_"]')
      while (playing() && performance.now() - started < 10000) {
        await new Promise(requestAnimationFrame)
        frames.push(place())
      }
      return { before, at, after: place(), frames, moving: moving.length }
    },
    [press, under, STOPS],
  )
}

/**
 * Checks that `seen` slid by about `by` along an axis: at the start of the fold it is where it was, at the end where it
 * settles, and at the stops between it is on its way, halfway at half time.
 */
function checkSlide(
  { check, px },
  where,
  what,
  seen,
  axis,
  way,
) {
  const travel = seen.after[axis] - seen.before[axis]
  const shares = seen.at.map((p) => (p[axis] - seen.before[axis]) / travel)
  const steps = seen.frames.slice(1).map((p, i) => Math.abs(p[axis] - seen.frames[i][axis]))
  const near = (
    share,
    wanted,
    limit,
  ) => Math.abs(share - wanted) * Math.abs(travel) <= limit
  const ok =
    Math.sign(travel) === way &&
    Math.abs(travel) > 8 &&
    near(shares[0], 0, 1.5) &&
    near(shares[4], 1, 1.5) &&
    Math.abs(shares[2] - 0.5) < 0.1 &&
    shares.every((share, i) => i === 0 || share > shares[i - 1])
  const places = shares.map((share) => `${Math.round(share * 100)}%`).join(', ')
  check(where, what, ok, `${px(travel)}, at ${places} of it at each stop, ${seen.moving} animations`)
  console.log(`  info ${where}: ${what}: ${px(travel)}, longest step of a frame ${px(Math.max(0, ...steps))}`)
}

/** An answer to "Same payment?", and undoing it: the payment that stays slides up and to the left, and back. */
export async function checkFold(
  { check, openCard, card, px },
  browser,
  viewport,
) {
  const where = `${viewport.name} a payment leaving`
  const { page, context } = await openCard(browser, viewport, 'named', { motion: 'no-preference' })
  await addHelpers(page)
  // The charge keeps its place in the list, as the payments above it do.
  const stays = card(page).getByRole('listitem').nth(1).locator('[data-review-id]')
  const steps = [
    ['Yes, same', page.getByRole('button', { name: /^Yes, same/ }).first(), -1],
    ['Undo', page.getByRole('button', { name: /^Undo/ }), 1],
    ['No, different', page.getByRole('button', { name: /^No, different/ }).first(), -1],
    ['Undo of that', page.getByRole('button', { name: /^Undo/ }), 1],
  ]
  for (const [name, button, way] of steps) {
    const seen = await follow(page, button, stays)
    checkSlide({ check, px }, where, `${name}: the payment that stays slides along the list`, seen, 'y', way)
    checkSlide({ check, px }, where, `${name}: the payment that stays slides sideways`, seen, 'x', way)
  }
  await context.close()
}

/** What is under the list closes up with a payment that leaves by any button, the card itself with the last one. */
export async function checkCardFolds(
  { check, openCard, card, dialog, px },
  browser,
  viewport,
) {
  const cases = [
    ['Add, the last payment', 'ready', (page) => card(page).getByRole('button', { name: /^Add / })],
    ['Mark paid', 'cardBills', (page) => card(page).getByRole('button', { name: /^Mark Travel Credit/ })],
    ["Don't add", 'three', (page) => dialog(page).getByRole('button', { name: "Don't add" })],
  ]
  for (const [name, set, target] of cases) {
    const where = `${viewport.name} ${name}`
    const { page, context } = await openCard(browser, viewport, set, { motion: 'no-preference' })
    await addHelpers(page)
    if (set === 'three') {
      await card(page)
        .getByRole('button', { name: /^Review / })
        .first()
        .click()
      await dialog(page)
        .getByText(/^From your bank/)
        .waitFor()
      await page.waitForFunction(() => document.getAnimations().length === 0)
    }
    const under = page.locator('section', { hasText: 'Net saving' }).first()
    const left = await follow(page, target(page), under)
    checkSlide({ check, px }, where, 'the page under the card slides up', left, 'y', -1)
    const back = await follow(page, page.getByRole('button', { name: /^Undo/ }), under)
    checkSlide({ check, px }, where, 'Undo slides it back down', back, 'y', 1)
    await context.close()
  }
}

/** A second press where the first one was lands on no row sliding into its place, and a press on one does nothing. */
export async function checkPressWhileFolding(
  { check, openCard, card, dialog },
  browser,
  viewport,
) {
  const where = `${viewport.name} a press while a payment leaves`
  const { page, context } = await openCard(browser, viewport, 'five', { motion: 'no-preference' })
  await addHelpers(page)
  const add = await card(page).getByRole('button', { name: /^Add / }).first().boundingBox()
  const next = await card(page)
    .getByRole('button', { name: /^Review / })
    .nth(1)
    .boundingBox()
  await page.evaluate(
    async ([first, second, stops]) => {
      const press = ({ x, y }) => window.pressNow(document.elementFromPoint(x, y))
      await press(first)
      const moving = window.foldAnimations()
      moving.forEach((a) => a.pause())
      // Not the very end, where the fold is over. Past halfway the next row is under the first press.
      for (const share of stops.slice(0, -1)) {
        moving.forEach((a) => (a.currentTime = share * a.effect.getComputedTiming().duration))
        await press(first)
        await press(second)
      }
      moving.forEach((a) => a.play())
    },
    [...[add, next].map((r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 })), STOPS],
  )
  await page.waitForTimeout(500)
  const left = await page
    .getByRole('heading', { name: /to review/ })
    .first()
    .textContent()
  check(where, 'only the payment pressed leaves', left.startsWith('4 to review'), left)
  check(where, 'nothing opens', (await dialog(page).count()) === 0)
  await context.close()
}
