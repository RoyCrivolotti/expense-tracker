/**
 * A payment in doubt, in a browser: one named after a monthly charge of another price, one named from another spelling
 * of its shop, and one its wording's history makes a refund. The row says the doubt in its note and offers Review,
 * never Add, and the review view says why.
 */

/** The note of the row whose button is named `name`: its text, whether it is cut, and the row's height. */
function measureRow(
  page,
  name,
) {
  return page.evaluate((label) => {
    const tap = [...document.querySelectorAll('button[data-review-id]')].find((b) =>
      b.getAttribute('aria-label')?.startsWith(label),
    )
    const row = tap?.closest('li')
    const note = tap && document.getElementById(tap.getAttribute('aria-describedby'))
    const shown = note?.querySelector('span') ?? note
    if (!row || !shown) return null
    return {
      text: note.textContent,
      cut: shown.scrollWidth > shown.clientWidth + 0.5,
      height: row.getBoundingClientRect().height,
      buttons: [...row.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? b.textContent),
      sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }
  }, name)
}

/** Each doubt, as the card and the review view say it. */
const DOUBTS = {
  usual: {
    what: 'not the usual price',
    row: 'Review Metro pass',
    note: 'Usually 40,00\u00a0€',
    why: 'because Metro pass is usually 40,00\u00a0€',
  },
  spelling: {
    what: 'a new spelling',
    row: 'Review Bakery',
    note: 'New spelling',
    why: "because it may be Bakery, which you saved under another spelling of this merchant's name",
  },
  refund: {
    what: 'a suggested refund',
    row: 'Review Shoe shop',
    note: 'Is it a refund?',
    why: 'because a message like this one was saved as a refund before. If you paid this, choose Expense.',
  },
}

/** `set` is the list of invented payments and the doubt it shows: `usual`, `spelling` or `refund`. */
export async function checkNameDoubt(
  { check, openCard, dialog, px, rowHeight },
  browser,
  viewport,
  set,
  theme = 'dark',
) {
  const doubt = DOUBTS[set]
  const where = `${viewport.name} ${theme}, ${doubt.what}`
  const { page, context } = await openCard(browser, viewport, set, { theme })
  const row = await measureRow(page, doubt.row)
  check(where, 'the payment is on the card under the name it was saved as before', row !== null)
  if (row === null) return context.close()
  check(where, 'the row says what is in doubt', row.text === doubt.note, row.text)
  check(where, 'the page does not scroll sideways', row.sideways <= 0, `by ${px(row.sideways)}`)
  const height = rowHeight(viewport)
  check(where, `the row is ${height.says}`, Math.abs(row.height - height.px) <= 1.5, px(row.height))
  // At the narrowest phone the note may not fit: that is reported for a person to look at, not failed.
  if (viewport.width >= 375) check(where, 'the note is shown whole', !row.cut, row.text)
  else console.log(`  info ${where}: the note is ${row.cut ? 'cut' : 'shown whole'}`)
  const adds = row.buttons.filter((b) => /^Add /.test(b))
  check(where, 'the row offers Review and no one-tap Add', adds.length === 0, row.buttons.join(' | '))
  const ready = await measureRow(page, 'Review Coffee')
  check(
    where,
    'a settled payment beside it still offers Add',
    ready?.buttons.some((b) => /^Add /.test(b)) === true,
    ready?.buttons.join(' | '),
  )
  await page.getByRole('button', { name: new RegExp(`^${doubt.row}`) }).click()
  await dialog(page)
    .getByText(/^From your bank/)
    .waitFor()
  const why = dialog(page).getByText(doubt.why, { exact: false })
  check(where, 'the review view says why', (await why.count()) === 1, await dialog(page).innerText())
  await context.close()
}
