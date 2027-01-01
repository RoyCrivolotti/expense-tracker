import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ExpenseDataset, Transaction } from '#src/types.ts'
import { makeAttachment, makeDataset, makeFlag } from '#src/testing/factories.ts'
import { buildLookup } from '../format'
import { Presence } from '../components/Presence'
import { MoneyFormatProvider } from '../hooks/MoneyFormatProvider'
import { EXIT_MS, setMotionDisabledForTests } from '../hooks/motion'
import { isReloadHeld } from '../hooks/updateReloadHold'
import { deliverReceipts } from '#src/data/receiptDownload.ts'
import { ExpenseReportView } from './ExpenseReportView'

vi.mock('#src/data/receiptDownload.ts', () => ({ deliverReceipts: vi.fn() }))

const work = makeFlag({ id: 1, name: 'Work travel', description: 'Reimbursable — submit monthly' })

function txn(
  id: number,
  date: string,
  overrides: Partial<Transaction> = {},
): Transaction {
  return {
    id,
    date,
    budgetMonth: date.slice(0, 7),
    description: `Txn ${id}`,
    accountId: 1,
    categoryId: 1,
    type: 'expense',
    amountCents: 10_000,
    cancelled: false,
    status: 'posted',
    flagId: 1,
    ...overrides,
  }
}

function renderPack(
  dataset: ExpenseDataset,
  flagId = 1,
  extra: { onOpenTransaction?: (txn: Transaction) => void } = {},
) {
  const onClose = vi.fn()
  render(
    <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
      <ExpenseReportView
        dataset={dataset}
        lookup={buildLookup(dataset)}
        flagId={flagId}
        onClose={onClose}
        issuedOn="2026-09-12"
        {...extra}
      />
    </MoneyFormatProvider>,
  )
  return { onClose }
}

function datasetWith(
  transactions: Transaction[],
  attachments: unknown[] = [],
): ExpenseDataset {
  return makeDataset({ flags: [work], transactions, attachments: attachments as never })
}

/** Clicks Download CSV and returns what the browser was handed. */
async function downloadedCsv(user: ReturnType<typeof userEvent.setup>): Promise<string> {
  let blob: Blob | undefined
  vi.stubGlobal('URL', {
    ...URL,
    createObjectURL: (b: Blob) => {
      blob = b
      return 'blob:x'
    },
    revokeObjectURL: vi.fn(),
  })
  const anchor = document.createElement('a')
  vi.spyOn(anchor, 'click').mockImplementation(() => {})
  vi.spyOn(document, 'createElement').mockReturnValueOnce(anchor)

  await user.click(screen.getByRole('button', { name: 'Download CSV' }))

  const text = await blob!.text()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  return text
}

describe('ExpenseReportView', () => {
  it('heads the report with the flag and the claimed period, not the flag’s private note', () => {
    renderPack(datasetWith([txn(1, '2026-05-02'), txn(2, '2026-05-09')]))

    expect(screen.getByRole('heading', { name: 'Work travel' })).toBeInTheDocument()
    // The flag's description is the claimant's own reminder to themselves.
    expect(screen.queryByText('Reimbursable — submit monthly')).not.toBeInTheDocument()
    expect(screen.getByText('Expense report')).toBeInTheDocument()
    expect(screen.getByText(/2 May.*9 May/)).toBeInTheDocument()
  })

  it('lists one row per transaction, oldest first', () => {
    renderPack(
      datasetWith([txn(1, '2026-05-09', { description: 'Taxi' }), txn(2, '2026-05-02', { description: 'Hotel' })]),
    )

    const rows = screen.getAllByRole('row').slice(1, 3)
    expect(within(rows[0]!).getByText('Hotel')).toBeInTheDocument()
    expect(within(rows[1]!).getByText('Taxi')).toBeInTheDocument()
  })

  it('shows the total the claim adds up to', () => {
    renderPack(datasetWith([txn(1, '2026-05-02'), txn(2, '2026-05-09')]))

    expect(screen.getByText('Total expenses')).toBeInTheDocument()
    // Once in the table's total row, once in the header where an approver looks first.
    expect(screen.getAllByText('200,00 €')).toHaveLength(2)
  })

  it('puts the total in the header', () => {
    renderPack(datasetWith([txn(1, '2026-05-02'), txn(2, '2026-05-09')]))

    expect(screen.getByText('Total').nextElementSibling).toHaveTextContent('200,00 €')
  })

  it('says “No receipt” on a line without one, rather than a bare dash', () => {
    renderPack(datasetWith([txn(1, '2026-05-02'), txn(2, '2026-05-09')], [makeAttachment({ id: 5, transactionId: 1 })]))

    expect(screen.getAllByText('No receipt')).toHaveLength(1)
  })

  it('warns about lines with no receipt, which is what gets a claim sent back', () => {
    renderPack(datasetWith([txn(1, '2026-05-02'), txn(2, '2026-05-09')], [makeAttachment({ id: 5, transactionId: 1 })]))

    expect(screen.getByText(/1 item has no receipt attached/)).toBeInTheDocument()
  })

  it('says nothing about receipts when every line has one', () => {
    renderPack(datasetWith([txn(1, '2026-05-02')], [makeAttachment({ id: 5, transactionId: 1 })]))

    expect(screen.queryByText(/no receipt attached/)).not.toBeInTheDocument()
  })

  it('prints each receipt full size, captioned with its transaction', () => {
    renderPack(
      datasetWith([txn(1, '2026-05-02', { description: 'Hotel' })], [makeAttachment({ id: 5, transactionId: 1 })]),
    )

    expect(screen.getByRole('img', { name: 'Receipt for Hotel' })).toHaveAttribute('src', '/api/expenses/attachments/5')
    expect(screen.getByText(/2 May.*Hotel.*100,00/)).toBeInTheDocument()
  })

  it('names the PDF and ties it to the numbered line rather than pretending to print it', () => {
    renderPack(
      datasetWith(
        [txn(1, '2026-05-02')],
        [
          makeAttachment({
            id: 5,
            transactionId: 1,
            contentType: 'application/pdf',
            hasThumb: false,
            originalName: 'invoice.pdf',
          }),
        ],
      ),
    )

    // The filename is what an approver matches against the separately-sent file,
    // and the R-number is what ties it back to a row in the table.
    expect(screen.getByText('invoice.pdf')).toBeInTheDocument()
    expect(screen.getByText(/is a PDF, sent as a separate attachment/)).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: /Receipt for/ })).not.toBeInTheDocument()
  })

  it('points at the screenshot route, which needs no PDF engine to work', () => {
    renderPack(
      datasetWith(
        [txn(1, '2026-05-02')],
        [
          makeAttachment({
            id: 5,
            transactionId: 1,
            contentType: 'application/pdf',
            hasThumb: false,
            originalName: 'invoice.pdf',
          }),
        ],
      ),
    )

    // Receipts already accept image/png, so this is a route that exists today
    // rather than a promise about a future feature.
    expect(screen.getByText(/attach a screenshot of it as an image/)).toBeInTheDocument()
  })

  it('offers a PDF receipt as a link, since the page cannot show it', () => {
    renderPack(
      datasetWith(
        [txn(1, '2026-05-02')],
        [
          makeAttachment({
            id: 5,
            transactionId: 1,
            contentType: 'application/pdf',
            hasThumb: false,
            originalName: 'invoice.pdf',
          }),
        ],
      ),
    )

    const link = screen.getByRole('link', { name: 'Open R1' })
    expect(link).toHaveAttribute('href', '/api/expenses/attachments/5')
    // Opened out of the report rather than navigating away from it — the sheet
    // holds unsaved nothing, but it is mid-task and printing is the next step.
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'))
  })

  it('shows a recorded reimbursement as a credit under the claim, not a claimed line', () => {
    renderPack(
      datasetWith([
        txn(1, '2026-05-02', { amountCents: 10_000 }),
        txn(2, '2026-06-14', { type: 'refund', amountCents: 4_000 }),
      ]),
    )

    // Claimed stays gross — a claim you submit must not net itself down by a
    // payment you are still waiting for.
    expect(screen.getByText('Already reimbursed')).toBeInTheDocument()
    // The row and the claimed total both read 100,00 €; the outstanding figure
    // is the one that has to differ.
    // The row, the header's Total and the table's total row.
    expect(screen.getAllByText('100,00 €')).toHaveLength(3)
    expect(screen.getByText('Total expenses')).toBeInTheDocument()
    // Named in the header and again as the table's last row.
    expect(screen.getAllByText('Outstanding')).toHaveLength(2)
    expect(screen.getAllByText('60,00 €')).toHaveLength(2)
    // Likewise the credit row and the "Less reimbursed" line.
    expect(screen.getAllByText('-40,00 €')).toHaveLength(2)
  })

  it('renders nothing for a flag with nothing to claim', () => {
    const { container } = render(
      <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
        <ExpenseReportView
          dataset={makeDataset({ flags: [work] })}
          lookup={buildLookup(makeDataset({ flags: [work] }))}
          flagId={1}
          onClose={vi.fn()}
        />
      </MoneyFormatProvider>,
    )

    expect(container).toBeEmptyDOMElement()
  })

  it('flags the body while open so the print rule can hide the app behind it', () => {
    const { unmount } = render(
      <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
        <ExpenseReportView
          dataset={datasetWith([txn(1, '2026-05-02')])}
          lookup={buildLookup(datasetWith([txn(1, '2026-05-02')]))}
          flagId={1}
          onClose={vi.fn()}
        />
      </MoneyFormatProvider>,
    )

    expect(document.body.dataset.reportOpen).toBe('true')

    unmount()

    expect(document.body.dataset.reportOpen).toBeUndefined()
  })

  it('prints on request', async () => {
    const print = vi.fn()
    vi.stubGlobal('print', print)
    renderPack(datasetWith([txn(1, '2026-05-02')]))

    await userEvent.click(screen.getByRole('button', { name: /Print or save as PDF/ }))

    expect(print).toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('closes', async () => {
    const { onClose } = renderPack(datasetWith([txn(1, '2026-05-02')]))

    await userEvent.click(screen.getByRole('button', { name: 'Back' }))

    expect(onClose).toHaveBeenCalled()
  })

  it('downloads the claim as a CSV', async () => {
    renderPack(datasetWith([txn(1, '2026-05-02')]))

    // Spied after render: React calls document.createElement too, and a
    // mockReturnValueOnce set up earlier is consumed by the first <div> it makes.
    const createObjectURL = vi.fn(() => 'blob:x')
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL: vi.fn() })
    const anchor = document.createElement('a')
    vi.spyOn(anchor, 'click').mockImplementation(() => {})
    vi.spyOn(document, 'createElement').mockReturnValueOnce(anchor)

    await userEvent.click(screen.getByRole('button', { name: 'Download CSV' }))

    expect(createObjectURL).toHaveBeenCalled()
    expect(anchor.download).toBe('work-travel-2026-05.csv')

    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })
})

describe('ExpenseReportView — the document', () => {
  it('prints the claimant, issue date, item count and currency', () => {
    const dataset = makeDataset({
      flags: [work],
      transactions: [txn(1, '2026-05-02')],
      settings: { ...makeDataset().settings, claimantName: 'Alex Moreno', currencyCode: 'EUR' },
    })
    renderPack(dataset)

    expect(screen.getByText('Alex Moreno')).toBeInTheDocument()
    expect(screen.getByText(/12 Sep/)).toBeInTheDocument()
    expect(screen.getByText('Items').nextElementSibling).toHaveTextContent('1')
    expect(screen.getByText('Currency').nextElementSibling).toHaveTextContent('EUR')
  })

  it('prints no internal reference code', () => {
    renderPack(datasetWith([txn(1, '2026-05-02')]))

    expect(screen.queryByText('Reference')).not.toBeInTheDocument()
    expect(screen.queryByText(/WT-2026/)).not.toBeInTheDocument()
  })

  it('omits the claimant line rather than printing a blank one', () => {
    renderPack(datasetWith([txn(1, '2026-05-02')]))

    expect(screen.queryByText('Claimant')).not.toBeInTheDocument()
  })

  it('prints the transaction notes as the line’s business purpose', () => {
    renderPack(datasetWith([txn(1, '2026-05-02', { notes: 'Kick-off with Acme' })]))

    expect(screen.getByText('Kick-off with Acme')).toBeInTheDocument()
  })

  it('cross-references each receipt so a row can be tied to its figure', () => {
    renderPack(
      datasetWith(
        [txn(1, '2026-05-02'), txn(2, '2026-05-04')],
        [
          makeAttachment({ id: 1, transactionId: 1 }),
          makeAttachment({ id: 2, transactionId: 1 }),
          makeAttachment({ id: 3, transactionId: 2 }),
        ],
      ),
    )

    // The row carries the refs; each figure below repeats its own.
    expect(screen.getByText('R1 R2')).toBeInTheDocument()
    expect(screen.getAllByText('R3')).toHaveLength(2)
  })

  it('lets a line with no receipt be opened from the warning', async () => {
    const onOpenTransaction = vi.fn()
    renderPack(datasetWith([txn(1, '2026-05-02', { description: 'Hotel Lisboa' })]), 1, {
      onOpenTransaction,
    })

    // This is the route for rows entered through bulk-add, which has no per-row
    // receipt affordance of its own.
    await userEvent.click(screen.getByRole('button', { name: /Hotel Lisboa/ }))

    expect(onOpenTransaction).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }))
  })

  it('still renders for an archived flag, so a settled claim can be reprinted', () => {
    const archived = makeFlag({ id: 1, name: 'Work travel', active: false })
    renderPack(makeDataset({ flags: [archived], transactions: [txn(1, '2026-05-02')] }))

    expect(screen.getByRole('heading', { name: 'Work travel' })).toBeInTheDocument()
  })
})

describe('ExpenseReportView — filtering to items with a receipt', () => {
  it('offers no toggle when every line already has a receipt', () => {
    renderPack(datasetWith([txn(1, '2026-05-02')], [makeAttachment({ id: 5, transactionId: 1 })]))

    expect(screen.queryByRole('radiogroup', { name: 'Filter the report by receipt' })).not.toBeInTheDocument()
  })

  it('drops the unreceipted line and re-totals once checked', async () => {
    const user = userEvent.setup()
    renderPack(
      datasetWith(
        [txn(1, '2026-05-02', { amountCents: 10_000 }), txn(2, '2026-05-09', { amountCents: 4_000 })],
        [makeAttachment({ id: 5, transactionId: 1 })],
      ),
    )

    await user.click(screen.getByRole('radio', { name: 'With receipt' }))

    const rows = screen.getAllByRole('row')
    expect(rows).toHaveLength(3) // header + the one receipted row + total
    expect(within(rows[2]!).getByText('100,00 €')).toBeInTheDocument()
    expect(screen.queryByText(/no receipt attached/)).not.toBeInTheDocument()
  })

  it('goes back to the full claim once switched back to all items', async () => {
    const user = userEvent.setup()
    renderPack(datasetWith([txn(1, '2026-05-02'), txn(2, '2026-05-09')], [makeAttachment({ id: 5, transactionId: 1 })]))

    await user.click(screen.getByRole('radio', { name: 'With receipt' }))
    await user.click(screen.getByRole('radio', { name: 'All items' }))

    expect(screen.getAllByRole('row')).toHaveLength(4) // header + both rows + total
  })

  it('says so, rather than rendering an empty sheet, when nothing has a receipt yet', async () => {
    const user = userEvent.setup()
    renderPack(datasetWith([txn(1, '2026-05-02'), txn(2, '2026-05-09')], []))

    await user.click(screen.getByRole('radio', { name: 'With receipt' }))

    expect(screen.getByText('None of these items have a receipt attached yet.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Download CSV' })).not.toBeInTheDocument()
  })
})

describe('ExpenseReportView — renaming the claim', () => {
  it('defaults the title to the flag name', () => {
    renderPack(datasetWith([txn(1, '2026-05-02')]))

    expect(screen.getByRole('heading', { name: 'Work travel' })).toBeInTheDocument()
  })

  it('renames the claim to something an employer can read, without the app open', async () => {
    const user = userEvent.setup()
    renderPack(datasetWith([txn(1, '2026-05-02')]))

    await user.click(screen.getByRole('button', { name: 'Rename' }))
    const input = screen.getByRole('textbox', { name: 'Report title' })
    await user.clear(input)
    await user.type(input, 'Alicante trip, August 2026{Enter}')

    expect(screen.getByRole('heading', { name: 'Alicante trip, August 2026' })).toBeInTheDocument()
  })

  it('discards the edit on Escape', async () => {
    const user = userEvent.setup()
    renderPack(datasetWith([txn(1, '2026-05-02')]))

    await user.click(screen.getByRole('button', { name: 'Rename' }))
    await user.type(screen.getByRole('textbox', { name: 'Report title' }), ' — draft{Escape}')

    expect(screen.getByRole('heading', { name: 'Work travel' })).toBeInTheDocument()
  })

  it('falls back to the previous title rather than printing a blank one', async () => {
    const user = userEvent.setup()
    renderPack(datasetWith([txn(1, '2026-05-02')]))

    await user.click(screen.getByRole('button', { name: 'Rename' }))
    await user.clear(screen.getByRole('textbox', { name: 'Report title' }))
    await user.keyboard('{Enter}')

    expect(screen.getByRole('heading', { name: 'Work travel' })).toBeInTheDocument()
  })

  it('carries the renamed title into the CSV filename', async () => {
    const user = userEvent.setup()
    renderPack(datasetWith([txn(1, '2026-05-02')]))
    await user.click(screen.getByRole('button', { name: 'Rename' }))
    await user.clear(screen.getByRole('textbox', { name: 'Report title' }))
    await user.type(screen.getByRole('textbox', { name: 'Report title' }), 'Alicante trip{Enter}')

    const createObjectURL = vi.fn(() => 'blob:x')
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL: vi.fn() })
    const anchor = document.createElement('a')
    vi.spyOn(anchor, 'click').mockImplementation(() => {})
    vi.spyOn(document, 'createElement').mockReturnValueOnce(anchor)

    await user.click(screen.getByRole('button', { name: 'Download CSV' }))

    expect(anchor.download).toBe('alicante-trip-2026-05.csv')

    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('carries the renamed title into the receipts pack name', async () => {
    const user = userEvent.setup()
    vi.mocked(deliverReceipts).mockResolvedValue('zipped')
    renderPack(
      datasetWith([txn(1, '2026-08-19')], [makeAttachment({ id: 5, transactionId: 1, contentType: 'image/jpeg' })]),
    )

    await user.click(screen.getByRole('button', { name: 'Rename' }))
    await user.clear(screen.getByRole('textbox', { name: 'Report title' }))
    await user.type(screen.getByRole('textbox', { name: 'Report title' }), 'Alicante trip{Enter}')

    await user.click(screen.getByRole('button', { name: 'Send receipts' }))

    expect(deliverReceipts).toHaveBeenCalledWith(expect.anything(), 'Alicante trip 2026-08 receipts')
  })
})

describe('ExpenseReportView — a reload of the app', () => {
  it('is held back while a report is open, since what is typed in it is kept nowhere else', () => {
    renderPack(datasetWith([txn(1, '2026-05-02')]))
    expect(isReloadHeld()).toBe(true)
    cleanup()
    expect(isReloadHeld()).toBe(false)
  })

  it('is not held back by a report with nothing in it, which draws nothing', () => {
    renderPack(datasetWith([]))
    expect(isReloadHeld()).toBe(false)
  })
})

describe('ExpenseReportView — the purpose line', () => {
  it('prints nothing until one is written', () => {
    renderPack(datasetWith([txn(1, '2026-05-02')]))

    expect(screen.getByRole('button', { name: 'Add a purpose' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
  })

  it('shows what the claimant writes under the title', async () => {
    const user = userEvent.setup()
    renderPack(datasetWith([txn(1, '2026-05-02')]))

    await user.click(screen.getByRole('button', { name: 'Add a purpose' }))
    await user.type(screen.getByRole('textbox', { name: 'Report purpose' }), 'Client visit, Madrid{Enter}')

    expect(screen.getByText('Client visit, Madrid')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add a purpose' })).not.toBeInTheDocument()
  })

  it('can be cleared again, unlike the title', async () => {
    const user = userEvent.setup()
    renderPack(datasetWith([txn(1, '2026-05-02')]))
    await user.click(screen.getByRole('button', { name: 'Add a purpose' }))
    await user.type(screen.getByRole('textbox', { name: 'Report purpose' }), 'Client visit{Enter}')

    await user.click(screen.getByRole('button', { name: 'Edit' }))
    await user.clear(screen.getByRole('textbox', { name: 'Report purpose' }))
    await user.keyboard('{Enter}')

    expect(screen.queryByText('Client visit')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add a purpose' })).toBeInTheDocument()
  })

  it('goes into the CSV', async () => {
    const user = userEvent.setup()
    renderPack(datasetWith([txn(1, '2026-05-02')]))
    await user.click(screen.getByRole('button', { name: 'Add a purpose' }))
    await user.type(screen.getByRole('textbox', { name: 'Report purpose' }), 'Client visit{Enter}')

    const csv = await downloadedCsv(user)

    expect(csv).toContain('Purpose,Client visit\n')
  })
})

describe('ExpenseReportView — the notes on each item', () => {
  it('offers no switch when no item has a note', () => {
    renderPack(datasetWith([txn(1, '2026-05-02')]))

    expect(screen.queryByRole('radiogroup', { name: 'Show or hide the notes on each item' })).not.toBeInTheDocument()
  })

  it('prints them by default and withholds them on request', async () => {
    const user = userEvent.setup()
    renderPack(datasetWith([txn(1, '2026-05-02', { notes: 'Ana paid, I owe her' })]))
    expect(screen.getByText('Ana paid, I owe her')).toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: 'Hide notes' }))

    expect(screen.queryByText('Ana paid, I owe her')).not.toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: 'Show notes' }))
    expect(screen.getByText('Ana paid, I owe her')).toBeInTheDocument()
  })

  it('keeps them out of the CSV too', async () => {
    const user = userEvent.setup()
    renderPack(datasetWith([txn(1, '2026-05-02', { notes: 'Ana paid, I owe her' })]))
    await user.click(screen.getByRole('radio', { name: 'Hide notes' }))

    const csv = await downloadedCsv(user)

    expect(csv).not.toContain('Ana paid')
    expect(csv).not.toContain('Notes')
  })
})

describe('ExpenseReportView — the saved PDF’s name', () => {
  it('names the page after the claim while it is open, then gives the app’s title back', () => {
    document.title = 'Keel'
    const { unmount } = render(
      <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
        <ExpenseReportView
          dataset={datasetWith([txn(1, '2026-05-02')])}
          lookup={buildLookup(datasetWith([txn(1, '2026-05-02')]))}
          flagId={1}
          onClose={vi.fn()}
        />
      </MoneyFormatProvider>,
    )

    expect(document.title).toBe('Work travel – 2026-05')

    unmount()

    expect(document.title).toBe('Keel')
  })

  it('follows a rename', async () => {
    const user = userEvent.setup()
    renderPack(datasetWith([txn(1, '2026-05-02')]))

    await user.click(screen.getByRole('button', { name: 'Rename' }))
    await user.clear(screen.getByRole('textbox', { name: 'Report title' }))
    await user.type(screen.getByRole('textbox', { name: 'Report title' }), 'Madrid trip{Enter}')

    expect(document.title).toBe('Madrid trip – 2026-05')
  })
})

describe('ExpenseReportView — sending the receipts on their own', () => {
  it('hands every receipt over, named and in a folder for the claim', async () => {
    const user = userEvent.setup()
    vi.mocked(deliverReceipts).mockResolvedValue('shared')
    renderPack(
      datasetWith(
        [txn(1, '2026-08-19', { description: 'Tren por trabajo', amountCents: 17_526 })],
        [makeAttachment({ id: 5, transactionId: 1, contentType: 'image/jpeg' })],
      ),
    )

    await user.click(screen.getByRole('button', { name: 'Send receipts' }))

    expect(deliverReceipts).toHaveBeenCalledWith(
      [{ attachmentId: 5, filename: 'R1 - 2026-08-19 - Tren por trabajo - 175,26 €.jpg' }],
      'Work travel 2026-08 receipts',
    )
  })

  it('falls back to the category name when a line has no description', async () => {
    const user = userEvent.setup()
    vi.mocked(deliverReceipts).mockResolvedValue('zipped')
    renderPack(
      datasetWith(
        [txn(1, '2026-08-19', { description: '', amountCents: 17_526 })],
        [makeAttachment({ id: 5, transactionId: 1, contentType: 'image/jpeg' })],
      ),
    )

    await user.click(screen.getByRole('button', { name: 'Send receipts' }))
    // Whatever the table prints for that row is what the file is called.
    const [named] = vi.mocked(deliverReceipts).mock.calls.at(-1)!
    expect(named[0]!.filename).not.toContain(' -  - ')
  })

  it('disables itself, with a reason, when nothing is attached', () => {
    renderPack(datasetWith([txn(1, '2026-08-19')], []))
    const button = screen.getByRole('button', { name: 'No receipts attached to this report' })
    expect(button).toBeDisabled()
  })

  it('surfaces a failure instead of appearing to do nothing', async () => {
    const user = userEvent.setup()
    vi.mocked(deliverReceipts).mockRejectedValue(new Error('Could not load receipt 5'))
    renderPack(datasetWith([txn(1, '2026-08-19')], [makeAttachment({ id: 5, transactionId: 1 })]))

    await user.click(screen.getByRole('button', { name: 'Send receipts' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load receipt 5')
  })

  it('stays quiet when the share sheet is dismissed', async () => {
    const user = userEvent.setup()
    // AbortError is what the share sheet raises on cancel. Reporting it as a
    // failure would tell the user something broke when they simply backed out.
    const abort = new Error('share cancelled')
    abort.name = 'AbortError'
    vi.mocked(deliverReceipts).mockRejectedValue(abort)
    renderPack(datasetWith([txn(1, '2026-08-19')], [makeAttachment({ id: 5, transactionId: 1 })]))

    await user.click(screen.getByRole('button', { name: 'Send receipts' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('ExpenseReportView — reopening a past report', () => {
  const payment = (overrides: Partial<Transaction> = {}) =>
    txn(99, '2026-06-14', {
      type: 'refund',
      amountCents: 20_000,
      description: 'Alicante expenses',
      ...overrides,
    })

  function renderPast(transactions: Transaction[]) {
    const dataset = datasetWith(transactions)
    render(
      <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
        <ExpenseReportView
          dataset={dataset}
          lookup={buildLookup(dataset)}
          settledByPaymentId={99}
          onClose={vi.fn()}
          issuedOn="2026-09-12"
        />
      </MoneyFormatProvider>,
    )
  }

  it('warns that a reprint will not match what was submitted', () => {
    // Recorded as 2 rows totalling 20,000; one was deleted afterwards.
    renderPast([txn(1, '2026-05-02', { settledBy: 99 }), payment({ reportCount: 2, reportCoveredCents: 20_000 })])

    expect(screen.getByText(/have changed since you sent it/i)).toBeInTheDocument()
  })

  it('stays quiet when the covered rows still match', () => {
    renderPast([txn(1, '2026-05-02', { settledBy: 99 }), payment({ reportCount: 1, reportCoveredCents: 10_000 })])

    expect(screen.queryByText(/have changed since you sent it/i)).not.toBeInTheDocument()
  })

  it('stays quiet on an open claim, which has nothing submitted to differ from', () => {
    renderPack(datasetWith([txn(1, '2026-05-02')]))

    expect(screen.queryByText(/have changed since you sent it/i)).not.toBeInTheDocument()
  })
})

describe('ExpenseReportView leaving', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    setMotionDisabledForTests(false)
  })
  afterEach(() => {
    vi.useRealTimers()
    setMotionDisabledForTests(true)
  })

  const tree = (show: boolean) => {
    const dataset = datasetWith([txn(1, '2026-05-02')])
    return (
      <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
        <Presence show={show} exitMs={EXIT_MS.fade}>
          <ExpenseReportView
            dataset={dataset}
            lookup={buildLookup(dataset)}
            flagId={1}
            onClose={vi.fn()}
            issuedOn="2026-09-12"
          />
        </Presence>
      </MoneyFormatProvider>
    )
  }

  it('fades out over the time it is held for, taking no taps meanwhile, then goes', () => {
    const { rerender } = render(tree(true))
    const overlay = screen.getByRole('button', { name: 'Back' }).closest<HTMLElement>('[class*="overlay"]')!
    expect(overlay.className).not.toContain('overlayLeaving')

    rerender(tree(false))

    expect(overlay.className).toContain('overlayLeaving')
    expect(overlay.hasAttribute('inert')).toBe(true)
    // The layer round it is not, or a second tap on Back would fall on the page.
    const layer = overlay.parentElement!
    expect(layer).not.toHaveAttribute('inert')
    expect(getComputedStyle(layer)).toMatchObject({ position: 'fixed', pointerEvents: 'auto' })
    expect(fireEvent.touchEnd(layer)).toBe(false)
    expect(overlay.style.getPropertyValue('--exit-ms')).toBe(`${EXIT_MS.fade}ms`)

    void act(() => vi.advanceTimersByTime(EXIT_MS.fade))
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull()
  })

  it('releases the print flag when it has gone, so the app prints again', () => {
    const { rerender } = render(tree(true))
    expect(document.body.dataset.reportOpen).toBe('true')

    rerender(tree(false))
    void act(() => vi.advanceTimersByTime(EXIT_MS.fade))

    expect(document.body.dataset.reportOpen).toBeUndefined()
  })

  const withDataset = (
    show: boolean,
    dataset: ExpenseDataset,
  ) => (
    <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
      <Presence show={show} exitMs={EXIT_MS.fade}>
        <ExpenseReportView
          dataset={dataset}
          lookup={buildLookup(dataset)}
          flagId={1}
          onClose={vi.fn()}
          issuedOn="2026-09-12"
        />
      </Presence>
    </MoneyFormatProvider>
  )

  it('keeps its content through the fade, even if the claim disappears from the dataset underneath it', () => {
    const withClaim = datasetWith([txn(1, '2026-05-02')])
    const { rerender } = render(withDataset(true, withClaim))
    expect(screen.getByText('Txn 1')).toBeInTheDocument()

    // The dataset now has nothing for this flag — read live, the report would return
    // null here and vanish before its fade has even started.
    rerender(withDataset(false, datasetWith([])))
    expect(screen.getByText('Txn 1')).toBeInTheDocument()

    void act(() => vi.advanceTimersByTime(EXIT_MS.fade))
    expect(screen.queryByText('Txn 1')).toBeNull()
  })
})

describe('ExpenseReportView, when receipt lists are read on request', () => {
  const rows = [txn(1, '2026-05-02'), txn(2, '2026-05-09'), txn(3, '2026-05-10', { type: 'refund' })]

  function renderWith(
    dataset: ExpenseDataset,
    counts: Record<number, number>,
    ensureReceipts = vi.fn(),
  ) {
    const view = (ds: ExpenseDataset) => (
      <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
        <ExpenseReportView
          dataset={ds}
          lookup={buildLookup(ds, counts)}
          flagId={1}
          onClose={vi.fn()}
          issuedOn="2026-09-12"
          ensureReceipts={ensureReceipts}
        />
      </MoneyFormatProvider>
    )
    const rendered = render(view(dataset))
    return { ...rendered, ensureReceipts, view }
  }

  it('asks for the lists of the claimed rows and of the credits', () => {
    const { ensureReceipts } = renderWith(datasetWith(rows), {})
    expect(ensureReceipts).toHaveBeenCalledWith([1, 2, 3])
  })

  it('waits for a list that is on its way rather than reporting the row as having no receipt', () => {
    renderWith(datasetWith(rows), { 1: 2 })
    expect(screen.getByText('Loading receipts…')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Download CSV' })).toBeNull()
    expect(screen.queryByText('Txn 1')).toBeNull()
  })

  it('shows the report once the lists have arrived', () => {
    const lists = [makeAttachment({ id: 1, transactionId: 1 }), makeAttachment({ id: 2, transactionId: 1 })]
    const { rerender, view } = renderWith(datasetWith(rows), { 1: 2 })
    rerender(view(datasetWith(rows, lists)))
    expect(screen.queryByText('Loading receipts…')).toBeNull()
    expect(screen.getByText('Txn 1')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download CSV' })).toBeInTheDocument()
  })

  it('shows the report at once when no list is pending, and asks for nothing without a reader', () => {
    renderPack(datasetWith(rows))
    expect(screen.getByText('Txn 1')).toBeInTheDocument()
    expect(screen.queryByText('Loading receipts…')).toBeNull()
  })
})
