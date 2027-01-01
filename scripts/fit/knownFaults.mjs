/**
 * A page with one of each fault `measure.mjs` looks for, and beside them good controls a careless rule would report.
 * `verify-fit.mjs` measures it before the app: a rule that stopped working would otherwise look like an app without
 * that fault, and a rule the app has no fault under (`no-press`) leaves no line in the baseline to go missing.
 */
import { measureFit, measureKeyboard } from './measure.mjs'

const PAGE = `<!doctype html>
<style>
  body, p, h2 { margin: 0; font: 16px/20px sans-serif; }
  p { white-space: nowrap; }
  section { margin-bottom: 20px; }
  label { display: block; }
  button, input { display: block; box-sizing: border-box; width: 44px; height: 44px; margin: 0; padding: 0; border: 0; }
  .small { position: relative; height: 20px; }
  .area::before { content: ''; position: absolute; inset: -12px 0; }
  .through::before { pointer-events: none; }
</style>
<main>
  <section><p style="width: 40px; overflow: hidden">Cut by its box</p></section>
  <section><input placeholder="A hint wider than its field" /></section>
  <section><p style="margin-left: 380px">Past the screen</p></section>
  <section><p style="width: 40px; border: 1px solid">Past its card</p></section>
  <section><p>One text</p><p style="margin-top: -20px">Another text</p></section>
  <section><p style="width: 40px; white-space: normal; overflow-wrap: anywhere">Unbreakable</p></section>
  <section><div role="group" aria-label="Scrolls" style="width: 100px; overflow-x: auto">
    <div style="width: 200px; height: 20px"></div>
  </div></section>
  <section><div role="group" aria-label="Fades" data-more-after style="height: 20px"></div></section>

  <section><button class="small" aria-label="Small"></button></section>
  <section><button class="small area" aria-label="Small with an area"></button></section>
  <section><button class="small area through" aria-label="Area lets presses through"></button></section>
  <section><div style="overflow: hidden; padding: 5px 0">
    <button class="small area" aria-label="Area clipped"></button>
  </div></section>
  <section><div style="overflow: hidden; height: 100px"><div style="overflow: auto; height: 100px">
    <div style="height: 200px"></div>
    <button class="small area" aria-label="Area a scroll away, inside a clip"></button>
    <div style="height: 300px"></div>
  </div></div></section>
  <section><div style="overflow: auto; height: 100px">
    <button class="small area" aria-label="Area past the top of a scroller"></button>
    <div style="height: 300px"></div>
  </div></section>
  <section><div style="overflow: hidden; height: 34px"><div style="overflow: auto; padding: 12px 0">
    <button class="small area" aria-label="Area clipped, in a box with nothing to scroll"></button>
  </div></div></section>

  <section><button aria-label="Lets presses through" style="pointer-events: none"></button></section>
  <section><label aria-label="Label lets presses through" style="pointer-events: none"><input type="checkbox" /></label></section>
  <section><label aria-label="Label takes the press"><input type="checkbox" style="pointer-events: none" /></label></section>
  <section><button aria-label="Disabled" disabled style="pointer-events: none"></button></section>
  <section><button aria-label="Marked disabled" aria-disabled="true" style="pointer-events: none"></button></section>
  <section><button aria-label="Decoration" aria-hidden="true" tabindex="-1" style="pointer-events: none"></button></section>
</main>
<aside>No control here</aside>
<div role="dialog" aria-label="Sheet" style="position: fixed; top: -40px; left: 0; width: 300px; height: 1000px">
  <h2>Title</h2>
  <input aria-label="Field" style="margin-top: 80px" />
  <button aria-label="Save" style="position: absolute; top: 900px"></button>
</div>`

/** Every fault in it. The pixels are left out where they turn on the system's font. */
const MAIN = [
  'card | p "Past its card" in p "Past its card"',
  'cut | p "Cut by its box"',
  'fade | group "Fades" 1px',
  'field | input "A hint wider than its field"',
  'no-press | button "Lets presses through" 0px',
  'no-press | label "Label lets presses through" 0px',
  'overlap | p "Another text" and p "One text"',
  'scroll-x | group "Scrolls" 100px',
  'screen-edge | p "Past the screen"',
  'target | button "Area clipped" 14px',
  'target | button "Area clipped, in a box with nothing to scroll" 10px',
  'target | button "Area past the top of a scroller" 12px',
  'target | button "Area lets presses through" 24px',
  'target | button "Small" 24px',
  'word-break | p "Unbreakable"',
]
const NO_CONTROL = ['walk | controls']
/** The button ends 52px below an 852px screen, further out than the title above it. */
const KEYBOARD = ['keyboard | dialog "Sheet" 52px']

const BY_FONT = new Set(['card', 'cut', 'field', 'overlap', 'screen-edge', 'word-break', 'walk'])

/** Throws when measuring that page does not give exactly the faults in it. */
export async function checkRules(browser) {
  const page = await browser.newPage({ viewport: { width: 393, height: 852 } })
  await page.setContent(PAGE)
  const handle = (selector) => page.locator(selector).elementHandle()
  const found = {
    main: await page.evaluate(measureFit, { root: await handle('main') }),
    aside: await page.evaluate(measureFit, { root: await handle('aside') }),
    dialog: await page.evaluate(measureKeyboard, {
      field: await handle('[aria-label="Field"]'),
      main: await handle('[aria-label="Save"]'),
    }),
  }
  await page.close()
  const wrong = Object.entries({ main: MAIN, aside: NO_CONTROL, dialog: KEYBOARD }).flatMap(([part, expected]) => {
    const seen = found[part].map((f) => `${f.rule} | ${f.element}${BY_FONT.has(f.rule) ? '' : ` ${f.px}px`}`)
    return [
      ...expected.filter((e) => !seen.includes(e)).map((e) => `  not found: ${e}`),
      ...seen.filter((s) => !expected.includes(s)).map((s) => `  found, and not expected: ${s}`),
    ]
  })
  if (wrong.length) {
    throw new Error(
      `The rules do not find what is in the page of known faults (scripts/fit/knownFaults.mjs), so nothing they say ` +
        `about the app would be true:\n${wrong.join('\n')}`,
    )
  }
}
