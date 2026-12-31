import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Transaction } from '#src/domain/types.ts'
import { syntheticLedger } from '#src/testing/syntheticLedger.ts'
import { buildExpenseModel } from '../buildExpenseModel'
import type { ExpenseModel } from '../expenseModel'
import { isReloadHeld } from '../hooks/updateReloadHold'
import { ExportStuckError } from '#src/data/exportAllTransactions.ts'
import { ExportDataSection } from './ExportDataSection'

const download = vi.hoisted(() => vi.fn())
vi.mock('#src/data/exportCsv.ts', () => ({ downloadTransactionsCsv: download }))

const dataset = syntheticLedger({ months: 2, perMonth: 3, seed: 1 })
const month = dataset.transactions[0]!.budgetMonth

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function windowed(read: () => Promise<Transaction[]>): ExpenseModel {
  return { ...buildExpenseModel(dataset), exportAll: { count: 12_345, read } }
}

const exportAll = () => screen.getByRole('button', { name: /Export all transactions to CSV|Exporting/ })

beforeEach(() => download.mockClear())

describe('ExportDataSection', () => {
  it('writes the month and then the whole dataset from the dataset it holds', () => {
    render(<ExportDataSection model={buildExpenseModel(dataset)} month={month} />)
    fireEvent.click(screen.getByRole('button', { name: `Export ${month} to CSV` }))
    expect(download).toHaveBeenLastCalledWith(dataset, { month })
    fireEvent.click(exportAll())
    expect(download).toHaveBeenLastCalledWith(dataset, {})
  })

  it('reads every transaction first when the model holds a window, saying how many, and writes those', async () => {
    const read = deferred<Transaction[]>()
    const model = windowed(() => read.promise)
    render(<ExportDataSection model={model} month={month} />)
    fireEvent.click(exportAll())
    expect(exportAll()).toHaveTextContent('Exporting 12,345 rows…')
    expect(exportAll()).toBeDisabled()
    expect(download).not.toHaveBeenCalled()
    // A reload of the app would drop what has been read.
    expect(isReloadHeld()).toBe(true)
    const all = dataset.transactions.slice(0, 2)
    await act(() => {
      read.resolve(all)
      return Promise.resolve()
    })
    expect(download).toHaveBeenCalledOnce()
    expect(download).toHaveBeenCalledWith({ ...model.dataset, transactions: all }, {})
    expect(exportAll()).toHaveTextContent('Export all transactions to CSV')
    expect(exportAll()).toBeEnabled()
    expect(isReloadHeld()).toBe(false)
  })

  it('still writes the month from the rows it holds while the rest is being read', () => {
    render(<ExportDataSection model={windowed(() => new Promise(() => undefined))} month={month} />)
    fireEvent.click(exportAll())
    fireEvent.click(screen.getByRole('button', { name: `Export ${month} to CSV` }))
    expect(download).toHaveBeenCalledOnce()
  })

  it('says nothing was saved when the read fails, and lets it be tried again', async () => {
    const read = deferred<Transaction[]>()
    render(<ExportDataSection model={windowed(() => read.promise)} month={month} />)
    fireEvent.click(exportAll())
    await act(() => {
      read.reject(new Error('offline'))
      return Promise.resolve()
    })
    expect(screen.getByRole('alert')).toHaveTextContent('nothing was saved')
    expect(download).not.toHaveBeenCalled()
    expect(exportAll()).toBeEnabled()
    fireEvent.click(exportAll())
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says something went wrong, not the connection, when the server keeps sending the same transactions', async () => {
    const read = deferred<Transaction[]>()
    render(<ExportDataSection model={windowed(() => read.promise)} month={month} />)
    fireEvent.click(exportAll())
    await act(() => {
      read.reject(new ExportStuckError())
      return Promise.resolve()
    })
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Something went wrong with the export, so nothing was saved. Try again in a moment.',
    )
    expect(download).not.toHaveBeenCalled()
  })

  it('says the file was not saved when writing it fails after every transaction was read', async () => {
    download.mockImplementationOnce(() => {
      throw new Error('out of memory')
    })
    const read = deferred<Transaction[]>()
    render(<ExportDataSection model={windowed(() => read.promise)} month={month} />)
    fireEvent.click(exportAll())
    await act(() => {
      read.resolve(dataset.transactions)
      return Promise.resolve()
    })
    expect(download).toHaveBeenCalledOnce()
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t save the file, so nothing was exported. Try again.')
    expect(exportAll()).toHaveTextContent('Export all transactions to CSV')
    expect(exportAll()).toBeEnabled()
    fireEvent.click(exportAll())
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says the file was not saved when writing a held ledger or a month fails', () => {
    download.mockImplementation(() => {
      throw new Error('blocked')
    })
    try {
      render(<ExportDataSection model={buildExpenseModel(dataset)} month={month} />)
      fireEvent.click(exportAll())
      expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t save the file')
      download.mockClear()
      fireEvent.click(screen.getByRole('button', { name: `Export ${month} to CSV` }))
      expect(download).toHaveBeenCalledOnce()
      expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t save the file')
    } finally {
      download.mockReset()
    }
  })
})

describe('ExportDataSection offline, on a copy that has the rows of some months only', () => {
  const months = [...new Set(dataset.transactions.map((t) => t.budgetMonth))].sort()
  const offline = (saved: string[]): ExpenseModel => ({ ...buildExpenseModel(dataset), savedMonths: new Set(saved) })

  it('offers no file of a month whose rows are not saved, and says why', () => {
    render(<ExportDataSection model={offline([months[1]!])} month={months[0]!} />)
    const button = screen.getByRole('button', { name: `Export ${months[0]} to CSV` })
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button).toHaveAccessibleDescription(/isn't available offline\. Reconnect to export it\./)
    fireEvent.click(button)
    expect(download).not.toHaveBeenCalled()
  })

  it('writes a month whose rows are saved, and says nothing', () => {
    render(<ExportDataSection model={offline([months[1]!])} month={months[1]!} />)
    const button = screen.getByRole('button', { name: `Export ${months[1]} to CSV` })
    expect(button).not.toHaveAttribute('aria-disabled')
    fireEvent.click(button)
    expect(download).toHaveBeenLastCalledWith(dataset, { month: months[1] })
    expect(screen.queryByText(/isn't available offline/)).toBeNull()
  })
})

describe('ExportDataSection offline, exporting every transaction of a window', () => {
  it('offers no file, since every row is read from the server, and says why', () => {
    const read = vi.fn(() => Promise.resolve(dataset.transactions))
    render(<ExportDataSection model={{ ...windowed(read), savedMonths: new Set([month]) }} month={month} />)
    expect(exportAll()).toHaveAttribute('aria-disabled', 'true')
    expect(exportAll()).toHaveAccessibleDescription('Exporting every transaction needs a connection.')
    fireEvent.click(exportAll())
    expect(read).not.toHaveBeenCalled()
    expect(download).not.toHaveBeenCalled()
  })

  it('writes a model of every row from its own rows, offline included', () => {
    render(<ExportDataSection model={buildExpenseModel(dataset)} month={month} />)
    expect(exportAll()).not.toHaveAttribute('aria-disabled')
    fireEvent.click(exportAll())
    expect(download).toHaveBeenLastCalledWith(dataset, {})
  })
})
