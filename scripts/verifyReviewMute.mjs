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
