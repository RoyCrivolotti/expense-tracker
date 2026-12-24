import { cleanup, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { resolveMoneyFormat } from '#src/engine/money.ts'
import { MoneyFormatProvider } from '../hooks/MoneyFormatProvider'
import { FigureText, Money } from './Money'
import { figureParts } from './figureParts'
import styles from './Money.module.css'

function renderMoney(
  cents: number,
  type: 'investment' | 'expense' | 'income' | 'refund',
) {
  render(
    <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
      <Money cents={cents} type={type} />
    </MoneyFormatProvider>,
  )
}

describe('Money', () => {
  it('reads money put into the portfolio as a debit and money taken out as a credit', () => {
    renderMoney(50_000, 'investment')
    expect(screen.getByText(/500,00/)).toHaveTextContent(/^−500,00/)
  })

  it('reads a withdrawal with a plus', () => {
    renderMoney(-50_000, 'investment')
    expect(screen.getByText(/500,00/)).toHaveTextContent(/^\+500,00/)
  })
})

describe('Money as a figure', () => {
  const FORMATS: [string, string][] = [
    ['EUR', 'de-DE'],
    ['EUR', 'en-US'],
    ['EUR', 'fr-FR'],
    ['USD', 'en-US'],
    ['GBP', 'de-DE'],
    ['CHF', 'en-US'],
    ['JPY', 'fr-FR'],
    ['INR', 'en-US'],
  ]
  const AMOUNTS = [0, 5, 99, 13_100, -13_100, 320_000, 123_456_78, -808_034_370, 1_000_000_000_00]

  function renderBoth(
    cents: number,
    currencyCode: string,
    numberLocale: string,
  ) {
    const { container } = render(
      <MoneyFormatProvider currencyCode={currencyCode} numberLocale={numberLocale}>
        <p data-kind="column">
          <Money cents={cents} signed />
        </p>
        <p data-kind="figure">
          <Money cents={cents} signed figure />
        </p>
      </MoneyFormatProvider>,
    )
    const column = container.querySelector('[data-kind="column"] > span')!
    const figure = container.querySelector('[data-kind="figure"] > span')!
    return { column, figure }
  }

  it('reads, copies and says the same whole amount as the column form, in every currency and number style', () => {
    for (const [currencyCode, numberLocale] of FORMATS) {
      for (const cents of AMOUNTS) {
        const { column, figure } = renderBoth(cents, currencyCode, numberLocale)
        expect(figure.textContent, `${cents} in ${currencyCode} ${numberLocale}`).toBe(column.textContent)
        cleanup()
      }
    }
  })

  it('sets the cents and a symbol after the number small, and keeps the minus and the units large', () => {
    const { figure } = renderBoth(-13_100, 'EUR', 'de-DE')
    expect(figure.textContent).toBe('−131,00 €')
    expect([...figure.querySelectorAll(`.${styles.minor}`)].map((n) => n.textContent)).toEqual([',00 €'])
    expect(figure).toHaveClass(styles.figure!)
    expect(figure).not.toHaveClass(styles.money!)
  })

  it('sets a symbol that goes first small too, after the sign', () => {
    const { figure } = renderBoth(123_456_78, 'USD', 'en-US')
    expect(figure.textContent).toBe('+$123,456.78')
    expect([...figure.querySelectorAll(`.${styles.minor}`)].map((n) => n.textContent)).toEqual(['$', '.78'])
  })

  it('keeps equal-width digits and one size in a column', () => {
    const { column } = renderBoth(-13_100, 'EUR', 'de-DE')
    expect(column).toHaveClass(styles.money!)
    expect(column.querySelector(`.${styles.minor}`)).toBeNull()
  })
})

describe('figureParts', () => {
  const eur = resolveMoneyFormat('EUR', 'de-DE')
  const join = (p: ReturnType<typeof figureParts>) => `${p.sign}${p.symbolBefore}${p.whole}${p.minor}${p.symbolAfter}`

  it('cuts at the last decimal mark only when the text ends in cents, a short form under a thousand included', () => {
    expect(figureParts('1.234,56 €', eur)).toEqual({
      sign: '',
      symbolBefore: '',
      whole: '1.234',
      minor: ',56',
      symbolAfter: ' €',
    })
    expect(figureParts('-0,05 €', eur)).toMatchObject({ sign: '-', whole: '0', minor: ',05' })
    expect(figureParts('−450,00 €', eur)).toMatchObject({ sign: '−', whole: '450', minor: ',00' })
    expect(figureParts('$450.00', resolveMoneyFormat('USD', 'en-US'))).toMatchObject({ whole: '450', minor: '.00' })
  })

  it("leaves a short form's decimals with the number: in 8,08M only the symbol is small", () => {
    expect(figureParts('8,08M €', eur)).toMatchObject({ whole: '8,08M', minor: '', symbolAfter: ' €' })
    expect(figureParts('−1,24M €', eur)).toMatchObject({ sign: '−', whole: '1,24M' })
    expect(figureParts('3.200 €', eur)).toMatchObject({ whole: '3.200', minor: '' })
  })

  it('never drops what it cannot read', () => {
    for (const text of ['—', '∞ €', '-∞ €', '12k', '1.234,5x €']) {
      expect(join(figureParts(text, eur))).toBe(text)
    }
    expect(figureParts('—', eur)).toMatchObject({ whole: '—', minor: '', symbolAfter: '' })
  })
})

describe('FigureText', () => {
  it('sets a figure with its own digit widths unless it is told it moves under a finger', () => {
    const { container } = render(
      <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
        <FigureText text="8,08M €" />
        <FigureText text="8,08M €" steady />
      </MoneyFormatProvider>,
    )
    const [still, steady] = [...container.querySelectorAll(':scope > span')]
    expect(still).toHaveClass(styles.figure!)
    expect(steady).toHaveClass(styles.money!)
    for (const node of [still!, steady!]) {
      expect(node.textContent).toBe('8,08M €')
      expect(node.querySelector(`.${styles.minor}`)?.textContent).toBe(' €')
    }
  })
})
