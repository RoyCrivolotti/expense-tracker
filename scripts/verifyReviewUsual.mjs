/**
 * A payment named after a monthly charge of another price, in a browser: the row says the usual price on its one
 * line and offers Review, never Add, and the review view says why.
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

export async function checkUsualPrice(
  { check, openCard, dialog, px, ROW_HEIGHT },
  browser,
  viewport,
  theme = 'dark',
) {
  const where = `${viewport.name} ${theme}, not the usual price`
  const { page, context } = await openCard(browser, viewport, 'usual', { theme })
  const row = await measureRow(page, 'Review Metro pass')
  check(where, 'the payment is on the card under the name saved for the monthly charge', row !== null)
  if (row === null) return context.close()
  check(where, 'the row says what that name usually costs', row.text === 'Usually 40,00\u00a0€', row.text)
  check(where, 'the page does not scroll sideways', row.sideways <= 0, `by ${px(row.sideways)}`)
  check(where, `the row is one line of ${ROW_HEIGHT}px`, Math.abs(row.height - ROW_HEIGHT) <= 1.5, px(row.height))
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
  await page.getByRole('button', { name: /^Review Metro pass/ }).click()
  await dialog(page)
    .getByText(/^From your bank/)
    .waitFor()
  const why = dialog(page).getByText('because Metro pass is usually 40,00\u00a0€', { exact: false })
  check(where, 'the review view says why', (await why.count()) === 1, await dialog(page).innerText())
  await context.close()
}
