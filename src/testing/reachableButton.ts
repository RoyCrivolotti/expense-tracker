import { isInaccessible } from '@testing-library/react'
import { expect } from 'vitest'

/**
 * The one button in `scope` with this name that a person can reach: what `getByRole('button', { name })` finds, for a
 * test that looks up many. `getByRole` works out the name of every button there from its styles, and jsdom goes
 * through every style sheet of the app for each reading: 40 to 90 readings a lookup in the payment form, which took a
 * test past its 15 s on a slow runner. This one picks by label or text first and reads styles for that button only.
 *
 * A button named another way (`aria-labelledby`, a label element, an icon's title) is not found, and throws.
 */
export function reachableButton(
  scope: HTMLElement,
  name: string | RegExp,
): HTMLElement {
  const isNamed = (button: HTMLElement) => {
    const text = (button.getAttribute('aria-label') ?? button.textContent).trim()
    return typeof name === 'string' ? text === name : name.test(text)
  }
  const found = [...scope.querySelectorAll<HTMLElement>('button')].filter((b) => isNamed(b) && !isInaccessible(b))
  if (found.length !== 1) throw new Error(`${found.length} buttons named ${String(name)} within reach, not one`)
  // A button element can be given another role, a tab's for one, and is then not a button to a screen reader.
  expect(found[0]).toHaveRole('button')
  expect(found[0]).toHaveAccessibleName(name)
  return found[0]!
}
