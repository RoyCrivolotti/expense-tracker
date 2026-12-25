import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Label } from '#src/types.ts'
import { TxnFiltersSheet } from './TxnFiltersSheet'

const labels: Label[] = [{ id: 1, name: 'Trip', color: '#10b981', sortOrder: 0, active: true }]

function renderSheet(onClose = vi.fn()) {
  render(
    <TxnFiltersSheet
      categories={[]}
      accounts={[]}
      flags={[]}
      labels={labels}
      status="all"
      categoryId="all"
      accountId="all"
      flagId="all"
      labelIds={[]}
      txnType="all"
      amountMin=""
      amountMax=""
      amountMinCents={null}
      amountMaxCents={null}
      dateScope="custom"
      customDateFrom="2026-10-01"
      customDateTo="2026-10-31"
      selectMode={false}
      onClose={onClose}
      onCategory={vi.fn()}
      onAccount={vi.fn()}
      onFlag={vi.fn()}
      onLabelIds={vi.fn()}
      onStatus={vi.fn()}
      onTxnType={vi.fn()}
      onAmountMin={vi.fn()}
      onAmountMax={vi.fn()}
      onDateScope={vi.fn()}
      onCustomDateFrom={vi.fn()}
      onCustomDateTo={vi.fn()}
    />,
  )
  return onClose
}

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)))

describe('TxnFiltersSheet — a picker open over the sheet', () => {
  it.each(['From date', 'To date'])('keeps Tab inside the %s picker, at both of its ends', async (field) => {
    renderSheet()
    fireEvent.click(screen.getByRole('button', { name: field }))
    const picker = screen.getByRole('dialog', { name: 'Choose a date' })
    for (const shiftKey of [false, true]) {
      for (let press = 0; press < 3; press++) {
        fireEvent.keyDown(document, { key: 'Tab', shiftKey })
        await settle()
        expect(picker.contains(document.activeElement), `${shiftKey ? 'Shift+' : ''}Tab ${press + 1}`).toBe(true)
      }
    }
  })

  it.each(['From date', 'To date'])('closes only the %s picker on Escape, not the sheet', (field) => {
    const onClose = renderSheet()
    fireEvent.click(screen.getByRole('button', { name: field }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Choose a date' })).not.toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('closes only the label picker on Escape, not the sheet', () => {
    const onClose = renderSheet()
    fireEvent.click(screen.getByRole('button', { name: 'Labels' }))
    expect(screen.getByRole('dialog', { name: 'Choose labels' })).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Choose labels' })).not.toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('takes the keys back once the picker has closed', async () => {
    const onClose = renderSheet()
    fireEvent.click(screen.getByRole('button', { name: 'From date' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    await settle()
    fireEvent.keyDown(document, { key: 'Escape' })
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce())
  })
})
