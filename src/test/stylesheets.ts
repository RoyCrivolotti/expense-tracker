/**
 * Decides, before a test file's imports run, whether its stylesheets arrive in full or cut down to
 * the properties in scripts/testStylesheetProperties.mjs (scripts/vitestStylesheets.mjs has the why).
 * A file asks for the full sheets with this line of its own:
 *
 *   // @test-stylesheets full
 *
 * In a cut-down file, reading any other style property from the page throws instead of returning
 * a value the full sheets would not have given, and so does reading the stylesheets themselves.
 * Forgetting the line fails the test that needed it, with this message, rather than passing it.
 */
import { readFileSync } from 'node:fs'
import { expect } from 'vitest'
import { KEPT_PROPERTIES } from '#scripts/testStylesheetProperties.mjs'

const FULL_STYLESHEETS_MARKER = /^\/\/ @test-stylesheets full$/m

declare global {
  var __fullStylesheets: boolean | undefined
}

// `TEST_STYLESHEETS=full npm test` loads the full sheets everywhere, to rule them out when a test
// behaves differently from the app.
const testPath = expect.getState().testPath
globalThis.__fullStylesheets =
  process.env.TEST_STYLESHEETS === 'full' ||
  (testPath !== undefined && FULL_STYLESHEETS_MARKER.test(readFileSync(testPath, 'utf8')))

const ASK =
  'Add the line `// @test-stylesheets full` to the test file to load the full stylesheets ' +
  '(docs/TESTING.md, "Stylesheets in screen tests").'

function refuse(what: string): never {
  throw new Error(
    `${what}, but this test file loads only the stylesheet rules for ${KEPT_PROPERTIES.join(', ')} and custom properties. ${ASK}`,
  )
}

const kept = new Set(KEPT_PROPERTIES)
const kebab = (name: string) => (name === 'cssFloat' ? 'float' : name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`))

/**
 * Whether jsdom computes `property` from stylesheets at all. A name it does not know (a typo,
 * `env(...)`) reads as '' whichever sheets are loaded, so it may pass.
 */
const computes = new Map<string, boolean>()
function isComputed(property: string): boolean {
  let known = computes.get(property)
  if (known === undefined) {
    const probe = document.createElement('div').style
    probe.setProperty(property, 'inherit')
    known = probe.getPropertyValue(property) !== ''
    computes.set(property, known)
  }
  return known
}

function checkRead(property: string) {
  const name = property.startsWith('--') ? property : property.toLowerCase()
  if (!kept.has(name) && !name.startsWith('--') && isComputed(name)) {
    refuse(`The test reads \`${name}\` from the page's styles`)
  }
}

/** A computed style that answers for the kept properties and throws for any other it computes. */
function guardComputedStyle(style: CSSStyleDeclaration): CSSStyleDeclaration {
  return new Proxy(style, {
    get(
      target,
      key,
    ) {
      if (key === 'getPropertyValue' || key === 'getPropertyPriority') {
        return (property: string) => {
          checkRead(property)
          return target[key](property)
        }
      }
      if (key === 'length' || key === 'item' || key === 'cssText' || key === Symbol.iterator) {
        refuse('The test lists every property of a computed style')
      }
      // Every other name is checked as a property: one jsdom does not compute (`setProperty`,
      // `then`, a matcher's probe) is let through by `checkRead`.
      if (typeof key === 'string') checkRead(kebab(key))
      const value = Reflect.get(target, key, target) as unknown
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value
    },
  })
}

if (!globalThis.__fullStylesheets && typeof window !== 'undefined') {
  const getComputedStyle = window.getComputedStyle.bind(window)
  window.getComputedStyle = (
    element: Element,
    pseudoElement?: string | null,
  ) => guardComputedStyle(getComputedStyle(element, pseudoElement))
  Object.defineProperty(document, 'styleSheets', {
    configurable: true,
    get: () => refuse("The test reads the page's stylesheets"),
  })
  Object.defineProperty(HTMLStyleElement.prototype, 'sheet', {
    configurable: true,
    get: () => refuse("The test reads the page's stylesheets"),
  })
}
