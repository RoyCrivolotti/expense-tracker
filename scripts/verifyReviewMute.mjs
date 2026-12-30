/**
 * "Never recommend…" at the end of the review view, in a browser: its second tap opens at the bottom of a form that
 * scrolls under a pinned bar, which jsdom cannot lay out. Run from `verify-review-card.mjs`, which passes its helpers in.
 */
export async function checkMuteWording(
  { check, openCard, dialog, box, TAP },
  browser,
  viewport,
) {
  const where = `${viewport.name} never recommend`
  const { page, context } = await openCard(browser, viewport, 'worded', { motion: 'no-preference' })
  await page.getByRole('button', { name: /^Review Gym/ }).click()
  const sheet = dialog(page)
  const never = sheet.getByRole('button', { name: 'Never recommend these' })
  await never.waitFor()
  await never.scrollIntoViewIfNeeded()
  const tap = await never.boundingBox()
  check(where, 'the button has a full tap area', tap.height >= TAP - 0.5, box(tap))

  // Both halves land on the same point, whatever opens under it.
  await never.dblclick()
  await page.waitForTimeout(400)
  const confirm = sheet.getByRole('button', { name: 'Never recommend them' })
  check(where, 'a double tap opens the question and does not answer it', (await confirm.count()) === 1)
  const [button, bar] = await Promise.all([
    confirm.boundingBox(),
    sheet.locator('[data-pinned-foot]').first().boundingBox(),
  ])
  check(
    where,
    'its answer opens clear of the pinned bar',
    button !== null && bar !== null && button.y + button.height <= bar.y + 0.5,
    `button ${button && box(button)}, bar ${bar && box(bar)}`,
  )
  const sideways = await sheet.evaluate((el) => el.scrollWidth - el.clientWidth)
  check(where, 'the sheet does not scroll sideways', sideways <= 0, `by ${sideways}px`)
  const keep = await sheet.getByRole('button', { name: 'Keep them' }).boundingBox()
  check(where, 'both answers have a full tap area', keep.height >= TAP - 0.5 && button.height >= TAP - 0.5, box(keep))

  await page.waitForTimeout(300)
  await confirm.dblclick()
  await page.waitForTimeout(400)
  const left = await page
    .getByRole('heading', { name: /to review/ })
    .first()
    .textContent()
  check(where, 'a double tap on the answer removes one payment', /^2 /.test(left), left)
  await context.close()
}

/** How many lines an element's text is set on. */
const linesOf = (el) => {
  const range = document.createRange()
  range.selectNodeContents(el)
  return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size
}

/**
 * The words the button stops are as long as the bank made them, and may have no space to break at: they wrap inside the
 * sheet, and the button's own label stays on one line, with large text (the root at 24px) as well. A row has no room for
 * its name at 320px in large text, so it is opened as a keyboard opens it.
 */
export async function checkMuteFits(
  { check, openCard, dialog, box },
  browser,
  viewport,
) {
  for (const [text, root] of [
    ['the usual text', ''],
    ['large text', '24px'],
  ]) {
    for (const [what, row] of [
      ['80 letters with no space', /^Review Gym/],
      ['quotes inside', /^Review Coffee/],
    ]) {
      const where = `${viewport.name} never recommend, ${what}, ${text}`
      const { page, context } = await openCard(browser, viewport, 'wordedOdd')
      await page.evaluate((px) => (document.documentElement.style.fontSize = px), root)
      await page.getByRole('button', { name: row }).focus()
      await page.keyboard.press('Enter')
      const sheet = dialog(page)
      const never = sheet.getByRole('button', { name: 'Never recommend these' })
      await never.waitFor()
      await never.scrollIntoViewIfNeeded()
      const words = sheet.getByText(/^Notifications worded/)
      const [label, quote, edge] = await Promise.all([
        never.boundingBox(),
        words.boundingBox(),
        sheet.evaluate((el) => {
          const r = el.getBoundingClientRect()
          return { right: r.right, sideways: el.scrollWidth - el.clientWidth }
        }),
      ])
      check(where, 'the label is on one line', (await never.evaluate(linesOf)) === 1, box(label))
      check(
        where,
        'the button and the words it stops stay inside the sheet',
        label.x + label.width <= edge.right && quote.x + quote.width <= edge.right && edge.sideways <= 0,
        `button ${box(label)}, words ${box(quote)}, sheet ends at ${edge.right}, scrolls ${edge.sideways}px`,
      )
      check(where, 'the words wrap', (await words.evaluate(linesOf)) > 1, box(quote))
      await context.close()
    }
  }
}
