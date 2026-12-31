import { describe, expect, it } from 'vitest'
import { themeValue, valuesOf } from '#src/testing/styleDeclarations.ts'

const STEPS = ['--weight-text', '--weight-strong', '--weight-title']
const DRAWN_OUTSIDE = ['components/OpeningScreen.module.css', 'debug/ViewportDebug.module.css']

describe('the weights of text', () => {
  it('are three', () => {
    expect(STEPS.map(themeValue)).toEqual(['500', '600', '700'])
  })

  it('are the only ones a style takes', () => {
    const step = new RegExp(
      `^(inherit|var\\((${STEPS.join('|')})\\)|var\\(--button-font-weight, var\\(--weight-strong\\)\\))$`,
    )
    const others = valuesOf('font-weight', '--button-font-weight')
      .filter(({ file }) => !DRAWN_OUTSIDE.includes(file))
      .filter(({ value }) => !step.test(value))
    expect(others).toEqual([])
  })
})
