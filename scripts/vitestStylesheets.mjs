/**
 * Screen tests load a cut-down copy of each stylesheet: only the declarations of the properties in
 * testStylesheetProperties.mjs, the ones that decide whether an element is shown, how it is named
 * and whether it takes clicks, and the few the app's scroll code reads. Working out an element's
 * style is most of what a role lookup (`getByRole`) costs in jsdom, and jsdom matches every rule of
 * every loaded sheet against each element it is asked about, so fewer rules is a faster lookup.
 *
 * Nothing a test can see changes. CSS picks a winner for each property on its own (cascade,
 * inheritance and `!important` are all per property), so dropping the other properties leaves the
 * computed value of a kept one exactly as it was. Custom properties stay as well, so a kept value
 * written with `var()` resolves the same. Class names are untouched: the CSS module is compiled in
 * full and only the text handed to the page is cut down.
 *
 * Anything else read from the page's styles throws in a cut-down file (src/test/stylesheets.ts),
 * so a test that needs a colour or a size cannot quietly read the wrong value. Such a file asks
 * for the full sheets with a line of its own: `// @test-stylesheets full`.
 */
import postcss from 'postcss'
import { KEPT_PROPERTIES, KEPT_SETTERS } from './testStylesheetProperties.mjs'

const KEPT = new Set([...KEPT_PROPERTIES, ...KEPT_SETTERS])

/**
 * The stylesheet with every declaration of another property removed, and the rules and at-rules
 * that are left empty. Order, selectors, `@media` and `!important` stay as written; keyframes go,
 * since jsdom runs no animation.
 * @param {string} css compiled CSS, class names already scoped
 * @returns {string}
 */
export function cutDownStylesheet(css) {
  const root = postcss.parse(css)
  root.walkAtRules(/keyframes$/i, (rule) => {
    rule.remove()
  })
  root.walkDecls((decl) => {
    const property = decl.prop.toLowerCase()
    if (!KEPT.has(property) && !property.startsWith('--')) decl.remove()
  })
  let removed = true
  while (removed) {
    removed = false
    root.walk((node) => {
      if ((node.type === 'rule' || node.type === 'atrule') && node.nodes !== undefined && node.nodes.length === 0) {
        node.remove()
        removed = true
      }
    })
  }
  return root.toString()
}

// What Vite's CSS plugin emits in dev and test mode, as of Vite 8: the compiled text in a
// constant, then one call that puts it on the page.
const CSS_CONSTANT = /^const __vite__css = ("(?:[^"\\\n]|\\.)*")$/m
const UPDATE_CALL = '__vite__updateStyle(__vite__id, __vite__css)'

/**
 * Gives each stylesheet module both texts, the full one and the cut-down one; which one reaches
 * the page is decided per test file at run time by `globalThis.__fullStylesheets`, which
 * src/test/stylesheets.ts sets before the file's imports run.
 * @returns {import('vite').Plugin}
 */
export function testStylesheets() {
  return {
    name: 'expense-tracker:test-stylesheets',
    enforce: 'post',
    transform(
      code,
      id,
    ) {
      if (!/\.css(?:$|\?)/.test(id) || /[?&](?:inline|raw|url)\b/.test(id)) return
      // A transform that puts nothing on the page (Vite's server-side one, which `vitest related`
      // reads the import graph through) has nothing to cut down.
      if (!code.includes('__vite__updateStyle')) return
      const constant = code.match(CSS_CONSTANT)
      if (constant === null || !code.includes(UPDATE_CALL)) {
        throw new Error(
          `${id}: the CSS module no longer has the shape scripts/vitestStylesheets.mjs rewrites. ` +
            'Vite has changed what it emits; update the two patterns there.',
        )
      }
      const cutDown = cutDownStylesheet(JSON.parse(constant[1]))
      return {
        code: code.replace(
          UPDATE_CALL,
          `__vite__updateStyle(__vite__id, globalThis.__fullStylesheets ? __vite__css : ${JSON.stringify(cutDown)})`,
        ),
        map: null,
      }
    },
  }
}
