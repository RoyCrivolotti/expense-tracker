/**
 * "Same payment?" on the To review card, measured in a real browser for `verify-review-card.mjs`, which hands over its own
 * helpers: that the question, its two items and its two answers fit a narrow phone in a font wider than this machine's,
 * and that a press on an answer reaches nothing else.
 */

/** Wider than the system font of a Mac, as the default font of a Linux machine is. */
const WIDE_FONT = '* { font-family: Verdana, "DejaVu Sans", sans-serif !important; }'

/** What of a question is cut, runs past the card or scrolls the page sideways. */
function misfits(tied) {
  return tied.evaluate((li) => {
    const edge = li.closest('section').getBoundingClientRect().right
    const parts = [
      ...li.querySelectorAll('[class*="_tieHead_"] p, [class*="_answers_"] span, [class*="_lead_"] > span'),
    ]
    const cut = parts.filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline')
    const past = [...li.querySelectorAll('*')].filter((el) => el.getBoundingClientRect().right > edge + 0.5)
    const doc = document.documentElement
    return {
      cut: cut.map((el) => el.textContent),
      past: past.map((el) => el.textContent),
      sideways: doc.scrollWidth - doc.clientWidth,
    }
  })
}

const SETS = [
  ['pair', 'two waiting'],
  ['duplicates', 'an entry with a long name'],
  ['longPair', 'two with long names'],
]

export async function checkSameFits(
  { check, openCard, card, dialog, box, px, TAP },
  browser,
  viewport,
) {
  for (const [set, what] of SETS) {
    for (const font of ['the usual font', 'a wide font']) {
      const where = `${viewport.name} same payment, ${what}, ${font}`
      const { page, context } = await openCard(browser, viewport, set)
      if (font === 'a wide font') await page.addStyleTag({ content: WIDE_FONT })
      const items = card(page).getByRole('listitem')
      for (const row of [items.filter({ hasText: 'Same payment?' }), items.filter({ hasText: 'No, different' })]) {
        const bad = await misfits(row.last())
        check(where, 'nothing that matters is cut', bad.cut.length === 0, bad.cut.join(' | '))
        check(where, 'nothing runs past the card', bad.past.length === 0, bad.past.join(' | '))
        check(where, 'the page does not scroll sideways', bad.sideways <= 0, `by ${px(bad.sideways)}`)
      }
      const last = items.filter({ hasText: 'No, different' }).last()
      const [yes, no] = await Promise.all(
        [/^Yes, same/, /^No, different/].map((name) => last.getByRole('button', { name }).boundingBox()),
      )
      const lines = await last.locator('[class*="_line_"]').last().boundingBox()
      const sideBySide = yes.x + yes.width <= no.x + 0.5
      const under = yes.y + yes.height <= no.y + 0.5
      check(where, 'the two answers do not overlap', sideBySide || under, `${box(yes)}, ${box(no)}`)
      check(where, `both have a ${TAP}px tap area`, Math.min(yes.height, no.height) >= TAP - 0.5, box(yes))
      check(where, 'which stays off the row above', lines.y + lines.height <= yes.y + 0.5, `${box(lines)}, ${box(yes)}`)
      if (font === 'the usual font') {
        const asked = await page.getByText('Same payment?').count()
        await page.mouse.click(yes.x + yes.width / 2, yes.y + 2)
        await page.waitForTimeout(300)
        const left = await page.getByText('Same payment?').count()
        check(where, 'a tap at its top answers and opens nothing', left < asked && (await dialog(page).count()) === 0)
      }
      await context.close()
    }
  }
}

/** The question in the review view: its answers in view on opening, and nothing cut in a wide font. */
export async function checkSameBlock(
  { check, openCard, dialog, inView, px },
  browser,
  viewport,
) {
  for (const [set, row] of [
    ['longPair', /^Review Supermercados/],
    ['duplicates', /^Review Supermercados/],
  ]) {
    const where = `${viewport.name} same payment, review view, ${set}`
    const { page, context } = await openCard(browser, viewport, set)
    await page.addStyleTag({ content: WIDE_FONT })
    await page.getByRole('button', { name: row }).first().click()
    const block = dialog(page).getByRole('region', { name: 'Same payment?' })
    await block.waitFor()
    await page.waitForTimeout(300)
    const wide = await block.evaluate((el) => el.scrollWidth - el.clientWidth)
    check(where, 'nothing in the question runs past it', wide <= 0, `by ${px(wide)}`)
    for (const name of [/^Yes, same/, /^No, different/]) {
      const button = block.getByRole('button', { name })
      await button.scrollIntoViewIfNeeded()
      const seen = await inView(button)
      check(where, `"${name.source}" can be pressed`, seen.ok, seen.at)
    }
    await context.close()
  }
}
