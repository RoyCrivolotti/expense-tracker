/**
 * The names a payment could go under, in a browser: the row counts them, and the review view offers them as buttons
 * under the description that fit the sheet at every width and fill the name and category without saving anything.
 */

/** The block of names in the open review view: where it sits, whether anything in it is cut, and each button's box. */
function measureBlock(page) {
  return page.evaluate(() => {
    const dialog = document.querySelector('[role="dialog"]')
    const first = [...dialog.querySelectorAll('button')].find((b) =>
      b.getAttribute('aria-label')?.startsWith('Fill in as'),
    )
    const block = first?.parentElement?.parentElement
    if (!block) return null
    const fields = [...dialog.querySelectorAll('label')]
    const top = (label) => fields.find((l) => l.textContent.startsWith(label))?.getBoundingClientRect().top ?? null
    const sheet = dialog.getBoundingClientRect()
    const box = block.getBoundingClientRect()
    return {
      top: box.top,
      description: top('Description'),
      category: top('Category'),
      inside: box.left >= sheet.left - 0.5 && box.right <= sheet.right + 0.5,
      sideways: dialog.scrollWidth - dialog.clientWidth,
      buttons: [...block.querySelectorAll('button')].map((b) => {
        const r = b.getBoundingClientRect()
        return { text: b.textContent, height: r.height, inside: r.left >= box.left - 0.5 && r.right <= box.right + 0.5 }
      }),
    }
  })
}

const fields = (
  page,
  dialog,
) =>
  dialog(page).evaluate((el) => {
    const of = (label) => [...el.querySelectorAll('label')].find((l) => l.textContent.startsWith(label))
    const category = of('Category')?.querySelector('select')
    return {
      description: of('Description')?.querySelector('input')?.value,
      category: category?.selectedOptions[0]?.textContent,
      focused: document.activeElement === of('Description')?.querySelector('input'),
    }
  })

export async function checkNames(
  { check, openCard, dialog, px, TAP },
  browser,
  viewport,
  theme = 'dark',
) {
  const where = `${viewport.name} ${theme}, names used before`
  const { page, context } = await openCard(browser, viewport, 'names', { theme })
  const row = page.locator('li', { has: page.getByRole('button', { name: /^Review Takeaway lunch/ }) }).first()
  const said = await row.innerText()
  check(where, 'the row counts the names the shop was saved under', said.includes('2 names used before'), said)
  await page.getByRole('button', { name: /^Review Takeaway lunch/ }).click()
  await dialog(page)
    .getByText(/^From your bank/)
    .waitFor()
  await dialog(page)
    .getByRole('button', { name: /^Fill in as/ })
    .first()
    .waitFor()
  const block = await measureBlock(page)
  check(where, 'the review view offers the names', block !== null)
  if (block === null) return context.close()
  const texts = block.buttons.map((b) => b.text)
  check(
    where,
    'each with its category, the suggested one first',
    texts.join(' | ') === 'Takeaway lunch · Dining out | Takeaway dinner · Dining out',
    texts.join(' | '),
  )
  check(
    where,
    'under the description and above the category',
    block.description !== null &&
      block.category !== null &&
      block.top > block.description &&
      block.top < block.category,
    `block at ${px(block.top)}, description ${block.description}, category ${block.category}`,
  )
  check(
    where,
    'inside the sheet, which does not scroll sideways',
    block.inside && block.sideways <= 0,
    px(block.sideways),
  )
  check(
    where,
    'every button whole and a full tap high',
    block.buttons.every((b) => b.inside && b.height >= TAP - 0.5),
    JSON.stringify(block.buttons),
  )
  await dialog(page).getByRole('button', { name: 'Fill in as Takeaway dinner, Dining out' }).click()
  const picked = await fields(page, dialog)
  check(
    where,
    'a pick fills the name and its category',
    picked.description === 'Takeaway dinner' && picked.category === 'Dining out',
    JSON.stringify(picked),
  )
  check(where, 'and saves nothing: the review view is still open', (await dialog(page).count()) === 1)
  await context.close()
}

/** A shop with more names than the form shows: four buttons, and one that only moves to the description. */
export async function checkManyNames(
  { check, openCard, dialog },
  browser,
  viewport,
) {
  const where = `${viewport.name} many names used before`
  const { page, context } = await openCard(browser, viewport, 'manyNames')
  await page.getByRole('button', { name: /^Review Market/ }).click()
  await dialog(page)
    .getByRole('button', { name: /^Fill in as/ })
    .first()
    .waitFor()
  const block = await measureBlock(page)
  const texts = block?.buttons.map((b) => b.text) ?? []
  check(where, 'four names and how many more', texts.length === 5 && texts[4] === 'and 2 more', texts.join(' | '))
  check(where, 'all inside the sheet', block?.inside === true && block.buttons.every((b) => b.inside))
  const before = await fields(page, dialog)
  await dialog(page)
    .getByRole('button', { name: /^2 more/ })
    .click()
  const after = await fields(page, dialog)
  check(
    where,
    '"and 2 more" moves to the description and changes nothing',
    after.focused && after.description === before.description && after.category === before.category,
    JSON.stringify(after),
  )
  await context.close()
}
