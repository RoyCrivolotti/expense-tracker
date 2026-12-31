import { describe, expect, it } from 'vitest'
import { themeValue, valuesOf } from '#src/testing/styleDeclarations.ts'

const STEPS = ['--text-xs', '--text-sm', '--text-md', '--text-lg', '--text-xl', '--text-2xl']

/** Sizes that are worked out from something else, or drawn to match something outside the style sheets. */
const OWN_SIZE: Record<string, string> = {
  'components/AmountField.module.css': 'the amount typed steps down so that it fits its line (amountFit.ts)',
  'components/CategoryDisc.module.css': 'the letter is a share of its disc',
  'components/Money.module.css': 'the cents are a share of their amount',
  'components/OpeningScreen.module.css': 'the word has the size the iPhone app’s launch screen draws it at',
  'components/buttons.module.css': 'a button takes the size the place it is in names',
  'debug/ViewportDebug.module.css': 'a panel for whoever builds the app',
}

describe('the sizes of text', () => {
  it('are six, each larger than the one before, and none under 12px', () => {
    const rems = STEPS.map((step) => Number(/^([\d.]+)rem$/.exec(themeValue(step))?.[1]))
    expect(rems).toEqual([0.75, 0.84375, 1, 1.125, 1.5, 2.5])
  })

  it('are the only ones a style takes', () => {
    const step = new RegExp(
      `^(var\\((${STEPS.join('|')}|--text-chart)\\)( !important)?|min\\(var\\((${STEPS.join('|')})\\), .+\\))$`,
    )
    const others = valuesOf('font-size', '--button-font-size')
      .filter(({ file }) => !(file in OWN_SIZE))
      // A field iOS would zoom the page for, a button's letter by its height, and a number inside a dot of the timeline.
      .filter(({ value }) => !/^(16px|max\(1rem, 16px\)|calc\(var\(--button-height\) \* 0\.43\)|9px)$/.test(value))
      .filter(({ value }) => !step.test(value))
    expect(others).toEqual([])
  })
})
