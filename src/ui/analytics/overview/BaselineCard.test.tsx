import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { resolveMoneyFormat, type SpendingBaseline } from '#src/engine/index.ts'
import { MoneyFormatContext } from '#src/ui/hooks/moneyFormatContext.ts'
import { GoalsTab } from '#src/ui/tabs/goals/GoalsTab.tsx'
import { NARROW_MQ } from '#src/ui/tabs/goals/useGoalsNarrow.ts'
import { buildExpenseModel } from '#src/ui/buildExpenseModel.ts'
import { installFakeMatchMedia } from '#src/testing/fakeMatchMedia.ts'
import { makeDataset, makeScenario } from '#src/testing/factories.ts'
import { makeActions } from '#src/testing/makeActions.ts'
import { styleSheet } from '#src/testing/styleDeclarations.ts'
import { BaselineCard } from './BaselineCard'
import styles from './overview.module.css'

beforeAll(() => {
  // The phone's layout, where every input of the plan is on the Scenarios view.
  installFakeMatchMedia((query) => query === NARROW_MQ)
  vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
})
afterEach(cleanup)

function baseline(meanMonthlyCents: number): SpendingBaseline {
  return {
    months: ['2026-05', '2026-06', '2026-07'],
    totalCents: meanMonthlyCents * 3,
    meanMonthlyCents,
    // Not the mean, so a figure taken from the median shows.
    medianMonthlyCents: meanMonthlyCents + 12_345,
    runRateAfterInstallmentsCents: meanMonthlyCents,
    planMonthlyCents: null,
    deltaVsPlanCents: null,
  }
}

describe('BaselineCard, the button into Goals', () => {
  it.each([
    ['EUR', 'de-DE', 101, '12,12 €', '12,12'],
    ['EUR', 'de-DE', 253_340, '30.400,80 €', '30.400,80'],
    ['EUR', 'de-DE', 10_288_066, '1.234.567,92 €', '1.234.567,92'],
    ['USD', 'en-US', 200_067, '$24,008.04', '24,008.04'],
    ['GBP', 'en-GB', 99_999, '£11,999.88', '11,999.88'],
    ['CHF', 'de-CH', 345_678, null, null],
    ['JPY', 'ja-JP', 12_345_600, null, null],
    ['EUR', 'de-DE', 0, '0,00 €', '0,00'],
  ])('says the figure the editor then holds (%s %s, %i)', (currency, locale, mean, shown, typed) => {
    const format = resolveMoneyFormat(currency, locale)
    const onUseInGoals = vi.fn()
    render(
      <MoneyFormatContext.Provider value={format}>
        <BaselineCard baseline={baseline(mean)} onUseInGoals={onUseInGoals} />
      </MoneyFormatContext.Provider>,
    )
    const button = screen.getByRole('button', { name: /a year in Goals$/ })
    const figure = button.querySelector('span')!.textContent
    if (shown !== null) expect(figure).toBe(shown)
    expect(button).toHaveAccessibleName(`Try ${figure} a year in Goals`)
    expect(screen.getByText(/Nothing\s+changes until you save there/).textContent).toBe(
      `Opens your plan in Goals with Annual spend at FI set to ${figure} (12 × your typical month, the mean). Nothing changes until you save there.`,
    )
    fireEvent.click(button)
    expect(onUseInGoals).toHaveBeenCalledWith(mean)
    cleanup()

    const model = buildExpenseModel(
      makeDataset({ goalScenarios: [makeScenario({ id: 1, name: 'Path A', isActive: true })] }),
    )
    render(
      <MoneyFormatContext.Provider value={format}>
        <GoalsTab model={model} actions={makeActions()} entry={{ kind: 'baseline', monthlyCents: mean }} />
      </MoneyFormatContext.Provider>,
    )
    fireEvent.click(screen.getByRole('tab', { name: 'Scenarios' }))
    const box = screen.getByRole<HTMLInputElement>('textbox', { name: 'Annual spend at FI' })
    if (typed !== null) expect(box.value).toBe(typed)
    // The box holds the figure without its symbol.
    expect(figure.replace(format.symbol, '').trim()).toBe(box.value)
  })

  it('says nothing about Goals where there is no way there', () => {
    render(<BaselineCard baseline={baseline(100)} />)
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByText(/until you save there/)).toBeNull()
  })
})

describe("BaselineCard, the plan's own row", () => {
  // jsdom draws nothing, so what lets the row fold is read from its style sheet. Without it, at 320px and 150% text, a
  // long percentage ran out of the card.
  it('folds between its words, the figure and the change, however long the percentage', () => {
    render(<BaselineCard baseline={{ ...baseline(34_600), planMonthlyCents: 1_256 }} />)
    const row = screen.getByText('Goals plan assumes').parentElement!
    expect(row).toHaveTextContent('Goals plan assumes13 € ▲ 2.655%')
    expect(row).toHaveClass(styles.kvRow!, styles.kvRowFolds!)
    expect(row.lastElementChild).toHaveClass(styles.kvFigures!)
    const rule = (selector: string) =>
      new RegExp(`\\${selector}\\s*\\{([^}]*)\\}`).exec(styleSheet('analytics/overview/overview.module.css'))?.[1]
    expect(rule('.kvRowFolds')).toMatch(/flex-wrap:\s*wrap/)
    expect(rule('.kvFigures')).toMatch(/flex-wrap:\s*wrap/)
  })
})
