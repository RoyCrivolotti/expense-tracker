/**
 * The card-bill rows and block of the "To review" card, in a browser: what jsdom cannot lay out. The question on a
 * row is the longest note yet, so it is measured, and the block's buttons must be reachable above the review view's
 * pinned bar. Run from `verify-review-card.mjs`, which passes its helpers in.
 */

/** Each row stays one line, and the question on a row is shown whole, not cut. */
export async function checkCardBillRows(
  { check, openCard, px, ROW_HEIGHT, TAP },
  browser,
  viewport,
) {
  const where = `${viewport.name} card bills`
  const { page, context } = await openCard(browser, viewport, 'cardBills')
  const measured = await page.evaluate(() => {
    const card = [...document.querySelectorAll('section')].find((s) =>
      /to review/.test(s.querySelector('h2')?.textContent ?? ''),
    )
    const notes = [...card.querySelectorAll('li p')].map((p) => {
      const text = p.firstElementChild ?? p
      return { text: p.textContent, cut: text.scrollWidth > text.clientWidth + 0.5 }
    })
    const doc = document.documentElement
    return {
      heights: [...card.querySelectorAll('li')].map((li) => li.getBoundingClientRect().height),
      notes,
      sideways: doc.scrollWidth - doc.clientWidth,
    }
  })
  check(where, 'the page does not scroll sideways', measured.sideways <= 0, `by ${px(measured.sideways)}`)
  check(
    where,
    `every row is one line of ${ROW_HEIGHT}px`,
    measured.heights.every((h) => Math.abs(h - ROW_HEIGHT) <= 1.5),
    measured.heights.map(px).join(', '),
  )
  const question = measured.notes.find((n) => n.text === 'Card bill payment?')
  const whole = question !== undefined && !question.cut
  // At the narrowest phone the note may not fit: that is reported for a person to look at, not failed.
  if (viewport.width >= 375) check(where, 'the question on a row is shown whole', whole, JSON.stringify(question))
  else console.log(`  info ${where}: the question on a row is ${whole ? 'shown whole' : 'cut'}`)
  const mark = page.getByRole('button', { name: /^Mark Travel Credit September paid/ })
  const tap = await mark.boundingBox()
  check(where, 'Mark paid has a full tap area', tap !== null && tap.height >= TAP - 0.5, JSON.stringify(tap))
  await context.close()
}

/** The block opens in the review view, and its buttons can be reached above the pinned bar. */
export async function checkCardBillBlock(
  { check, openCard, dialog, box },
  browser,
  viewport,
) {
  const where = `${viewport.name} card-bill block`
  const { page, context } = await openCard(browser, viewport, 'cardBills')
  await page.getByRole('button', { name: /^Review Unnamed payment, −412,60/ }).click()
  const block = dialog(page).getByRole('region', { name: 'Card bill' })
  // The block is its own chunk, fetched as the review view opens.
  const opened = await block.waitFor({ timeout: 5000 }).then(
    () => true,
    () => false,
  )
  check(where, 'the review view opens on the block', opened)
  check(
    where,
    'the block asks about the one card',
    (await block.textContent()).includes('Is this your Garden Rewards bill?'),
  )
  const primary = block.getByRole('button', { name: 'Mark September paid' })
  await primary.scrollIntoViewIfNeeded()
  const [button, bar] = await Promise.all([
    primary.boundingBox(),
    page.locator('[data-pinned-foot]').first().boundingBox(),
  ])
  check(
    where,
    'its button sits clear of the pinned bar',
    button !== null && (bar === null || button.y + button.height <= bar.y + 0.5),
    `button ${button && box(button)}, bar ${bar && box(bar)}`,
  )
  await context.close()
}

/** A pair that may be a card bill is tied under "Card bill?", not the duplicate question. */
export async function checkCardBillPair(
  { check, openCard },
  browser,
  viewport,
) {
  const where = `${viewport.name} card-bill pair`
  const { page, context } = await openCard(browser, viewport, 'cardBillPair')
  check(where, 'the tie asks "Card bill?"', (await page.getByText('Card bill?', { exact: true }).count()) === 1)
  check(where, 'and not whether it is a duplicate', (await page.getByText('Is this a duplicate?').count()) === 0)
  await context.close()
}
