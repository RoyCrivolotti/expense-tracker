/**
 * The card-bill rows and block of the "To review" card, in a browser: what jsdom cannot lay out. The question on a
 * row is the longest note yet, so it is measured, and the block's buttons must be reachable above the review view's
 * pinned bar. Run from `verify-review-card.mjs`, which passes its helpers in.
 */

/**
 * Fonts as wide as an iPhone's: what Linux has first, then macOS. The system font of a Linux runner is wider, and says
 * nothing about what fits on a phone.
 */
const PHONE_WIDTH_FONTS = ['Liberation Sans', 'Arial']

/** Draws the page in the first of those fonts this machine has, and says which. Null when it has none. */
async function usePhoneWidthFont(page) {
  const font = await page.evaluate((fonts) => {
    const probe = document.createElement('span')
    probe.textContent = 'Card bill payment? mmmiii'
    probe.style.cssText = 'position: fixed; visibility: hidden; white-space: nowrap; font-size: 40px'
    document.body.append(probe)
    const widthIn = (family) => {
      probe.style.fontFamily = family
      return probe.getBoundingClientRect().width
    }
    // A missing font quietly falls back to the next one named, so it is here when the next one makes no difference.
    // (`local()` would say so outright, but WebKit on Linux does not find a bold face by its name.)
    const here = fonts.find((f) => widthIn(`'${f}', monospace`) === widthIn(`'${f}', serif`))
    probe.remove()
    return here ?? null
  }, PHONE_WIDTH_FONTS)
  if (font) await page.addStyleTag({ content: `* { font-family: '${font}' !important }` })
  return font
}

/** The question on a row, as drawn: how wide its text is, and the room it has. */
function measureQuestion(page) {
  return page.evaluate(() => {
    const note = [...document.querySelectorAll('section li p')].find((p) => p.textContent === 'Card bill payment?')
    const shown = note?.firstElementChild ?? note
    if (!shown) return { text: 0, room: 0, cut: true }
    const range = document.createRange()
    range.selectNodeContents(shown)
    return {
      text: range.getBoundingClientRect().width,
      room: shown.clientWidth,
      cut: shown.scrollWidth > shown.clientWidth + 0.5,
    }
  })
}

/**
 * Each row keeps its height (one line, or on a 320px phone the name over the rest), and the question on a row is shown
 * whole, not cut.
 */
export async function checkCardBillRows(
  { check, openCard, px, rowHeight, TAP },
  browser,
  viewport,
) {
  const where = `${viewport.name} card bills`
  const { page, context } = await openCard(browser, viewport, 'cardBills')
  const measured = await page.evaluate(() => {
    const card = [...document.querySelectorAll('section')].find((s) =>
      /to review/.test(s.querySelector('h2')?.textContent ?? ''),
    )
    const doc = document.documentElement
    return {
      heights: [...card.querySelectorAll('li')].map((li) => li.getBoundingClientRect().height),
      sideways: doc.scrollWidth - doc.clientWidth,
    }
  })
  check(where, 'the page does not scroll sideways', measured.sideways <= 0, `by ${px(measured.sideways)}`)
  check(
    where,
    `every row is ${rowHeight(viewport).says}`,
    measured.heights.every((h) => Math.abs(h - rowHeight(viewport).px) <= 1.5),
    measured.heights.map(px).join(', '),
  )
  const font = await usePhoneWidthFont(page)
  const fonts = PHONE_WIDTH_FONTS.join(', ')
  check(where, 'this machine has a font as wide as a phone’s', font !== null, `install one of: ${fonts}`)
  const question = await measureQuestion(page)
  const said = `${px(question.text)} of text in ${px(question.room)}, ${font}`
  // An inline element has no width of its own, and would never read as cut.
  check(where, 'the question on a row can be measured', question.room > 0 && question.text > 0, said)
  const whole = !question.cut
  console.log(`  info ${where}: the question is ${said}`)
  // At the narrowest phone the note may not fit: that is reported for a person to look at, not failed.
  if (viewport.width >= 375) check(where, 'the question on a row is shown whole', whole, said)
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

/** A pair that may be a card bill is tied under "Card bill?", not "Same payment?". */
export async function checkCardBillPair(
  { check, openCard },
  browser,
  viewport,
) {
  const where = `${viewport.name} card-bill pair`
  const { page, context } = await openCard(browser, viewport, 'cardBillPair')
  check(where, 'the tie asks "Card bill?"', (await page.getByText('Card bill?', { exact: true }).count()) === 1)
  check(where, 'and not "Same payment?"', (await page.getByText('Same payment?').count()) === 0)
  await context.close()
}
