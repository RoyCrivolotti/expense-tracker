/**
 * Payments the bank announced for a later day, on the "To review" card in a browser: kept apart below the payments
 * waiting now, under an "Announced" heading, soonest first, each with its day and Review and never the one-tap Add, and
 * left out of the card's number and the Dashboard tab's until their day comes. The page's clock is the fixed "today"
 * of `verifyReviewCardData.mjs`, so none of this depends on the day it runs. Run from `verify-review-card.mjs`, which
 * passes its helpers in.
 */

/** What the card and the tab show, read from the page. */
function measure(page) {
  return page.evaluate(() => {
    const card = [...document.querySelectorAll('section')].find((s) =>
      /to review/i.test(s.querySelector('h2')?.textContent ?? ''),
    )
    const doc = document.documentElement
    const rowsOf = (list) =>
      [...(list?.querySelectorAll(':scope > li') ?? [])].map((li) => {
        const note = li.querySelector('p')
        const shown = note?.firstElementChild ?? note
        return {
          height: li.getBoundingClientRect().height,
          note: note?.textContent ?? '',
          text: li.textContent ?? '',
          cut: shown ? shown.scrollWidth > shown.clientWidth + 0.5 : true,
          buttons: [...li.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? b.textContent),
        }
      })
    const group = card.querySelector('[role="group"]')
    const label = group && document.getElementById(group.getAttribute('aria-labelledby'))
    const lists = [...card.querySelectorAll('ul')]
    return {
      count: card.querySelector('[aria-expanded] span:nth-of-type(2)')?.textContent ?? '',
      tabs: [...document.querySelectorAll('[aria-label$="to review"]')].map((el) => el.getAttribute('aria-label')),
      now: rowsOf(lists.find((ul) => !group?.contains(ul))),
      group: group && {
        heading: label?.tagName === 'H3' ? label.textContent : null,
        visible: group.getBoundingClientRect().height > 0 && !group.closest('[inert]'),
        rows: rowsOf(group.querySelector('ul')),
      },
      sideways: doc.scrollWidth - doc.clientWidth,
    }
  })
}

const named = (
  rows,
  name,
) => rows.find((r) => r.buttons.some((b) => b.includes(name)))
const reviewOnly = (row) =>
  !!row && row.buttons.some((b) => /^Review /.test(b)) && !row.buttons.some((b) => /^Add /.test(b))

/** The card with payments waiting now and two still to come: the group, its order, its rows and the pager. */
async function checkGroup(
  { check, openCard, dialog, px, rowHeight },
  browser,
  viewport,
  theme,
  where,
) {
  const { page, context } = await openCard(browser, viewport, 'announced', { theme })
  const seen = await measure(page)
  const all = [...seen.now, ...(seen.group?.rows ?? [])]
  check(where, 'the page does not scroll sideways', seen.sideways <= 0, `by ${px(seen.sideways)}`)
  check(
    where,
    `every row is ${rowHeight(viewport).says}`,
    all.every((r) => Math.abs(r.height - rowHeight(viewport).px) <= 1.5),
    all.map((r) => px(r.height)).join(', '),
  )
  check(where, 'the card counts two, leaving out the two still to come', seen.count === '2 to review', seen.count)
  check(
    where,
    'the Dashboard tab counts two',
    seen.tabs.length > 0 && seen.tabs.every((t) => t === '2 payments to review'),
    seen.tabs.join(', ') || 'no badge',
  )
  const utility = named(seen.now, 'Example Utility')
  check(
    where,
    'the payments waiting now come first, the one whose day has come among them as "Announced"',
    seen.now.length === 2 && !!named(seen.now, 'Coffee') && utility?.note === 'Announced',
    JSON.stringify(seen.now.map((r) => r.text)),
  )
  check(where, 'which offers Review', reviewOnly(utility))
  check(
    where,
    'a ready payment beside it still offers Add',
    named(seen.now, 'Coffee')?.buttons.some((b) => /^Add /.test(b)) === true,
  )
  const group = seen.group
  check(
    where,
    'the ones still to come sit in a group under an "Announced" heading',
    group?.heading === 'Announced',
    JSON.stringify(group),
  )
  const rows = group?.rows ?? []
  check(
    where,
    'soonest first, each with its day under the amount',
    rows.length === 2 && rows[0].text.includes('Charges 16 Oct') && rows[1].text.includes('Charges 18 Oct'),
    JSON.stringify(rows.map((r) => r.text)),
  )
  check(where, 'with Review and never Add', rows.length === 2 && rows.every(reviewOnly))
  check(
    where,
    'with the note after "Announced", shown whole',
    rows.every((r) => r.note !== 'Announced' && !r.cut),
    JSON.stringify(rows.map((r) => r.note)),
  )
  // Review opens the add form on the day the bank named, so it can be added early on purpose, and the pager walks
  // the list in the card's order: the group comes last.
  await page
    .getByRole('button', { name: /^Review Water Co/ })
    .first()
    .click()
  await dialog(page).waitFor()
  // A phone draws the browser's own date input, a wide screen a button with the day on it: both are named "Date".
  const date = await dialog(page)
    .locator('[aria-label="Date"]')
    .first()
    .evaluate((el) => (el instanceof HTMLInputElement ? el.value : el.textContent))
  check(where, 'Review opens the form on the day the bank named', /2026-10-16|16 Oct/.test(date ?? ''), date)
  const spot = await dialog(page).getByRole('group', { name: 'Payments to review' }).textContent()
  check(where, 'the pager counts the group after the rest', spot.includes('3 of 4'), spot)
  await context.close()
}

export async function checkAnnounced(
  helpers,
  browser,
  viewport,
  theme,
) {
  const { check, openCard } = helpers
  const where = `${viewport.name} ${theme} announced`
  await checkGroup(helpers, browser, viewport, theme, where)

  const folded = await openCard(browser, viewport, 'announced', { theme, fold: 'folded' })
  const shut = await measure(folded.page)
  check(where, 'folded, the card still counts two', shut.count === '2 to review', shut.count)
  check(where, 'and the group folds away with the rest', shut.group?.visible === false, JSON.stringify(shut.group))
  await folded.context.close()

  const only = await openCard(browser, viewport, 'announcedOnly', { theme })
  const alone = await measure(only.page)
  check(where, 'a card of only announced payments shows no number', /^To review/.test(alone.count), alone.count)
  check(
    where,
    'and no empty part above its group',
    alone.now.length === 0 && alone.group?.rows.length === 1,
    JSON.stringify(alone),
  )
  check(where, 'and the Dashboard tab shows no number', alone.tabs.length === 0, alone.tabs.join(', '))
  await only.context.close()
}
