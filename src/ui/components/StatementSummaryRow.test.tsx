import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { StatementSummaryRow } from './StatementSummaryRow'
import styles from './StatementSummaryRow.module.css'

const CHARGE = 137_345

describe('StatementSummaryRow', () => {
  it('says Due, in the due tone, for an unpaid statement with a charge', () => {
    render(<StatementSummaryRow name="Iberia Icon" amountCents={CHARGE} paid={false} />)

    expect(screen.getByText('Due').className).toContain(styles.due!)
  })

  it('says when a statement was paid, in the paid tone', () => {
    render(<StatementSummaryRow name="Iberia Icon" amountCents={CHARGE} paid paidOn="2026-06-15" />)

    const status = screen.getByText('Paid · 15 Jun')
    expect(status.className).toContain(styles.paid!)
    expect(status.className).not.toContain(styles.due!)
  })

  it('says Paid without a date when an older statement has none', () => {
    render(<StatementSummaryRow name="Iberia Icon" amountCents={CHARGE} paid />)

    expect(screen.getByText('Paid')).toBeInTheDocument()
  })

  it('has no tone when there is nothing to settle', () => {
    render(<StatementSummaryRow name="Iberia Icon" amountCents={0} paid={false} />)

    const status = screen.getByText('Nothing to settle')
    expect(status.className).not.toContain(styles.due!)
    expect(status.className).not.toContain(styles.paid!)
  })

  it('reads a month with more refunds than spending as a credit, with nothing to pay and no minus', () => {
    render(<StatementSummaryRow name="October 2026" amountCents={-29_050} paid={false} />)

    const status = screen.getByText('Nothing to pay')
    expect(status.className).not.toContain(styles.due!)
    expect(status.className).not.toContain(styles.paid!)
    const amount = screen.getByText(/^Credit/)
    expect(amount).toHaveTextContent(/^Credit 290,50\s€$/)
    expect(amount.className).toContain(styles.amountCredit!)
    expect(screen.queryByText(/−/)).toBeNull()
  })

  it('reads a settled credit as Settled with its day, in the paid tone', () => {
    render(<StatementSummaryRow name="October 2026" amountCents={-29_050} paid paidOn="2026-11-03" />)

    expect(screen.getByText('Settled · 3 Nov').className).toContain(styles.paid!)
    expect(screen.queryByText(/Paid/)).toBeNull()
  })

  it("draws a credit's amount in the positive-money colour on its card", () => {
    // jsdom does no styling, so the rule is read from the stylesheet.
    const css = readFileSync(resolve(process.cwd(), 'src/ui/components/StatementSummaryRow.module.css'), 'utf8')
    expect(css.match(/\.amountCredit \{([^}]*)\}/)?.[1]).toMatch(/color:\s*var\(--exp-income-text\);/)
  })

  it('keeps a month of exactly zero as it was, and a charge with its minus', () => {
    const { rerender } = render(<StatementSummaryRow name="October 2026" amountCents={0} paid={false} />)
    expect(screen.getByText('Nothing to settle')).toBeInTheDocument()
    expect(screen.queryByText(/^Credit/)).toBeNull()

    rerender(<StatementSummaryRow name="October 2026" amountCents={CHARGE} paid={false} />)
    expect(screen.getByText(/−1\.373,45/)).toBeInTheDocument()
  })

  it('keeps its tinted box unless it is asked to sit plain on its card', () => {
    const { rerender } = render(<StatementSummaryRow name="Iberia Icon" amountCents={CHARGE} paid={false} />)
    const item = () => screen.getByText('Iberia Icon').closest(`.${styles.item!}`)!

    expect(item().className).not.toContain(styles.plain!)
    rerender(<StatementSummaryRow name="Iberia Icon" amountCents={CHARGE} paid={false} plain />)
    expect(item().className).toContain(styles.plain!)
  })

  it('puts the subtitle before the status', () => {
    render(
      <StatementSummaryRow
        name="Iberia Icon statement"
        subtitle="June 2026"
        amountCents={CHARGE}
        paid
        paidOn="2026-06-15"
      />,
    )

    expect(screen.getByText(/June 2026/)).toHaveTextContent('June 2026 · Paid · 15 Jun')
  })

  it('is a button named by what it shows, status and amount included', () => {
    render(<StatementSummaryRow name="Iberia Icon" amountCents={CHARGE} paid={false} onPress={vi.fn()} />)

    const name = screen.getByRole('button').textContent
    expect(screen.getByRole('button', { name: /^Iberia Icon Due/ })).toBeInTheDocument()
    expect(name).toContain('1.373,45')
  })

  it('shows a chevron when it can be pressed, kept out of its name', () => {
    render(<StatementSummaryRow name="Iberia Icon" amountCents={CHARGE} paid={false} onPress={vi.fn()} />)

    const button = screen.getByRole('button')
    expect(button).toHaveTextContent('›')
    expect(button).not.toHaveAccessibleName(expect.stringContaining('›'))
  })

  it('keeps the amount and the chevron in one group, so a narrow row moves them under the name together', () => {
    const { container } = render(
      <StatementSummaryRow name="Iberia Icon" amountCents={CHARGE} paid={false} onPress={vi.fn()} plain />,
    )
    const end = container.querySelector(`.${styles.end!}`)!

    expect(end.querySelector(`.${styles.amount!}`)).not.toBeNull()
    expect(end.querySelector(`.${styles.chevron!}`)).not.toBeNull()
  })

  it('has no chevron when it cannot be pressed', () => {
    const { container } = render(<StatementSummaryRow name="Iberia Icon" amountCents={CHARGE} paid={false} />)

    expect(container).not.toHaveTextContent('›')
  })

  it('is plain content, not a button, when it cannot be pressed', () => {
    render(<StatementSummaryRow name="Iberia Icon" amountCents={CHARGE} paid={false} />)

    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.getByText('Iberia Icon')).toBeInTheDocument()
  })

  describe('mark as paid today', () => {
    const markPaid = () => screen.queryByRole('button', { name: 'Mark as paid today for Iberia Icon' })

    it('is not offered unless the caller asks for it', () => {
      render(<StatementSummaryRow name="Iberia Icon" amountCents={CHARGE} paid={false} onPress={vi.fn()} />)

      expect(markPaid()).not.toBeInTheDocument()
    })

    it('is named for the card it belongs to and runs its handler', async () => {
      const onMarkPaidToday = vi.fn()
      render(
        <StatementSummaryRow
          name="Iberia Icon"
          amountCents={CHARGE}
          paid={false}
          onPress={vi.fn()}
          onMarkPaidToday={onMarkPaidToday}
        />,
      )

      await userEvent.click(markPaid()!)

      expect(onMarkPaidToday).toHaveBeenCalledTimes(1)
    })

    it('does not press the row when it is pressed', async () => {
      const onPress = vi.fn()
      render(
        <StatementSummaryRow
          name="Iberia Icon"
          amountCents={CHARGE}
          paid={false}
          onPress={onPress}
          onMarkPaidToday={vi.fn()}
        />,
      )

      await userEvent.click(markPaid()!)

      expect(onPress).not.toHaveBeenCalled()
    })

    it('sits beside the row, not inside it, so no button holds another', () => {
      render(
        <StatementSummaryRow
          name="Iberia Icon"
          amountCents={CHARGE}
          paid={false}
          onPress={vi.fn()}
          onMarkPaidToday={vi.fn()}
        />,
      )

      const row = screen.getByRole('button', { name: /^Iberia Icon/ })
      expect(row).not.toContainElement(markPaid())
    })

    it('is disabled with the row while a save is in flight', () => {
      render(
        <StatementSummaryRow
          name="Iberia Icon"
          amountCents={CHARGE}
          paid={false}
          disabled
          onPress={vi.fn()}
          onMarkPaidToday={vi.fn()}
        />,
      )

      expect(markPaid()).toBeDisabled()
      expect(screen.getByRole('button', { name: /^Iberia Icon/ })).toBeDisabled()
    })
  })
})

/** The declarations of one rule in the row's stylesheet: jsdom lays nothing out, so the fit is read from the rules. */
function rule(selector: string): string {
  const css = readFileSync(resolve(process.cwd(), 'src/ui/components/StatementSummaryRow.module.css'), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  )
  const found = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1]?.replace(/\s+/g, ' ').trim() === selector)
  expect(found).toHaveLength(1)
  return found[0]?.[2] ?? ''
}

describe('a statement row that runs out of room', () => {
  it('lets every row, boxed or plain, move the amount and chevron under the name rather than overlap them', () => {
    expect(rule('.row')).toMatch(/flex-wrap:\s*wrap;/)
    expect(rule('.body')).toMatch(/min-width:\s*min-content;/)
    expect(rule('.end')).toMatch(/display:\s*flex;/)
    expect(rule('.end')).toMatch(/margin-left:\s*auto;/)
  })

  it('caps a name at the room its own box leaves, so a word wider than that breaks instead of running out', () => {
    expect(rule('.item')).toMatch(/container-type:\s*inline-size;/)
    // Boxed: 0.85rem padding on each side, the 2rem icon and the 0.75rem gap. Plain: 0.25rem padding a side.
    expect(rule('.title, .meta')).toMatch(/max-width:\s*calc\(100cqi - 4\.45rem\);/)
    expect(rule('.plain .title, .plain .meta')).toMatch(/max-width:\s*calc\(100cqi - 3\.25rem\);/)
  })

  it('breaks inside a word only once it is wider than that room, not whenever the row is squeezed', () => {
    // break-word, unlike anywhere, leaves a word's width in the name's min-content, so the amount moves under the name
    // before any word is broken.
    expect(rule('.title, .meta')).toMatch(/overflow-wrap:\s*break-word;/)
    expect(rule('.title, .meta')).not.toMatch(/anywhere/)
  })
})
