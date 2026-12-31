import { describe, expect, it } from 'vitest'
import { themeValue, valuesOf } from '#src/testing/styleDeclarations.ts'

const STEPS = ['--radius-sm', '--radius-md', '--radius-lg', '--radius-full']
/** A mark: a swatch, a tick, the end of a bar. */
const MARK = /^([0-4]px|0\.25rem)$/

describe('the corners of a box', () => {
  it('are three, and fully round', () => {
    expect(STEPS.map(themeValue)).toEqual(['0.5rem', '0.75rem', '1.25rem', '999px'])
  })

  it('are the only ones a style takes', () => {
    const step = new RegExp(`^(0|inherit|50%|var\\((${STEPS.join('|')})\\))$`)
    const others = valuesOf('border-radius', 'border-end-start-radius', 'border-end-end-radius', '--button-radius')
      .filter(({ file }) => file !== 'debug/ViewportDebug.module.css')
      // The egg under the tab you are on, and a button that takes the corner its place names.
      .filter(({ value }) => !/^(50% \/ .+|var\(--button-radius, var\(--radius-md\)\))$/.test(value))
      .filter(({ value }) => !value.split(' ').every((corner) => step.test(corner) || MARK.test(corner)))
    expect(others).toEqual([])
  })
})
