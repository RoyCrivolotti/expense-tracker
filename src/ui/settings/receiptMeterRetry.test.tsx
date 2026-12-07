import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { sortedMonths } from '#src/domain/engine/dates.ts'
import { installFakeMatchMedia } from '#src/testing/fakeMatchMedia.ts'
import { makeAttachment } from '#src/testing/factories.ts'
import { memorySource } from '#src/testing/ledgerSource.ts'
import { makeActions } from '#src/testing/makeActions.ts'
import { syntheticLedger } from '#src/testing/syntheticLedger.ts'
import { SettingsTab } from '#src/ui/tabs/SettingsTab.tsx'
import { useLedgerData } from '#src/ui/useLedgerData.ts'

beforeAll(() => {
  installFakeMatchMedia()
})

const FAILED = "Couldn't read the receipts. Refresh to try again."

describe.each([13, 20])('the receipt meter over a ledger of %i months', (count) => {
  const base = syntheticLedger({ months: count, perMonth: 10, seed: count })
  const oldest = [...base.transactions].sort((a, b) => a.budgetMonth.localeCompare(b.budgetMonth))[0]!
  // A receipt on the oldest row, which a window of 13 months does not hold once there are more months than that.
  const dataset = { ...base, attachments: [makeAttachment({ id: 9_001, transactionId: oldest.id, byteSize: 50_000 })] }
  const month = sortedMonths(dataset.transactions.map((t) => t.budgetMonth)).at(-1)!

  it('says a failed read failed, and a refresh reads every receipt and shows the meter', async () => {
    const source = memorySource(dataset)
    const read = source.readReceiptsPart.bind(source)
    source.readReceiptsPart = vi.fn().mockRejectedValueOnce(new Error('down')).mockImplementation(read)
    const handle: { reload?: () => void } = {}
    function Screen() {
      const data = useLedgerData(source)
      handle.reload = data.reload
      if (!data.model) return null
      return (
        <SettingsTab model={data.model} month={month} actions={makeActions()} theme="dark" onThemeChange={vi.fn()} />
      )
    }
    const { container } = render(<Screen />)
    await waitFor(() => expect(within(container).getAllByRole('tab', { name: 'Data' }).length).toBeGreaterThan(0))
    fireEvent.click(within(container).getAllByRole('tab', { name: 'Data' })[0]!)
    await screen.findByText(FAILED)
    expect(screen.queryByText(/receipts? stored/)).toBeNull()

    act(() => handle.reload!())
    await screen.findByText(/1 receipt stored/)
    expect(screen.queryByText(FAILED)).toBeNull()
    expect(screen.queryByText('Reading the receipts…')).toBeNull()
  })
})
