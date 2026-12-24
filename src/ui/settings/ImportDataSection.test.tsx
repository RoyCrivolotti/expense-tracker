import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '#src/data/apiClient.ts'
import type { NewTransaction } from '#src/domain/data/dataSource.ts'
import { chooseFile, csvOf, renderSection } from '#src/testing/importKit.tsx'

const sizes = (mock: ReturnType<typeof vi.fn>): number[] =>
  mock.mock.calls.map(([inputs]) => (inputs as NewTransaction[]).length)
const descriptions = (mock: ReturnType<typeof vi.fn>): string[] =>
  mock.mock.calls.flatMap(([inputs]) => (inputs as NewTransaction[]).map((row) => row.description))
const confirm = () => fireEvent.click(screen.getByRole('button', { name: /Confirm import|Importing/ }))

beforeEach(() => localStorage.clear())

describe('ImportDataSection, the words above the buttons', () => {
  it('says categories and accounts must be set up first, since the file uses their names', () => {
    renderSection(() => Promise.resolve())
    expect(
      screen.getByText(/Set up your categories and accounts first: the file must use their names\./),
    ).toBeInTheDocument()
  })
})

describe('ImportDataSection, a file of more rows than a request takes', () => {
  it('sends it in requests of a hundred rows and says how many it imported', async () => {
    const { container, createTransactions } = renderSection(() => Promise.resolve())
    await chooseFile(container, csvOf(250))
    expect(await screen.findByText('250 rows ready')).toBeInTheDocument()
    confirm()
    expect((await screen.findAllByText('Imported 250 transactions')).length).toBeGreaterThan(0)
    expect(sizes(createTransactions)).toEqual([100, 100, 50])
    expect(descriptions(createTransactions)).toEqual(Array.from({ length: 250 }, (_, i) => `Import ${i + 1}`))
  })

  it('is one request for a hundred rows or fewer, and says what it always did', async () => {
    const { container, createTransactions } = renderSection(() => Promise.resolve())
    await chooseFile(container, csvOf(5))
    confirm()
    expect((await screen.findAllByText('Imported 5 transactions')).length).toBeGreaterThan(0)
    expect(sizes(createTransactions)).toEqual([5])
  })

  it('shows how many rows are saved while it goes on', async () => {
    let release: () => void = () => undefined
    let calls = 0
    const { container } = renderSection(() => {
      calls += 1
      return calls === 2 ? new Promise<void>((resolve) => (release = resolve)) : Promise.resolve()
    })
    await chooseFile(container, csvOf(250))
    confirm()
    await screen.findByRole('button', { name: 'Importing… 100 of 250' })
    expect(screen.getByRole('button', { name: 'Importing… 100 of 250' })).toBeDisabled()
    release()
    await screen.findAllByText('Imported 250 transactions')
  })

  it('does not let another file be chosen while the import goes on, since its rows and its stop would replace the first file’s', async () => {
    let release: () => void = () => undefined
    let calls = 0
    const { container } = renderSection(() => {
      calls += 1
      return calls === 2 ? new Promise<void>((resolve) => (release = resolve)) : Promise.resolve()
    })
    const opened = vi.spyOn(container.querySelector<HTMLInputElement>('input[type="file"]')!, 'click')
    await chooseFile(container, csvOf(250))
    fireEvent.click(screen.getByRole('button', { name: 'Choose CSV file' }))
    expect(opened).toHaveBeenCalledTimes(1)
    confirm()
    await screen.findByRole('button', { name: 'Importing… 100 of 250' })
    fireEvent.click(screen.getByRole('button', { name: 'Choose CSV file' }))
    expect(screen.getByRole('button', { name: 'Choose CSV file' })).toBeDisabled()
    expect(opened).toHaveBeenCalledTimes(1)
    release()
    await screen.findAllByText('Imported 250 transactions')
    expect(screen.getByRole('button', { name: 'Choose CSV file' })).toBeEnabled()
  })

  it('says how many were imported when a later request is refused, keeps the rest, and sends only the rest when confirmed again', async () => {
    let refuse = true
    let calls = 0
    const { container, createTransactions } = renderSection(() => {
      calls += 1
      return refuse && calls === 2 ? Promise.reject(new ApiError('Row 30: Unknown category', 400)) : Promise.resolve()
    })
    await chooseFile(container, csvOf(250))
    confirm()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(
      'Imported 100 of 250 transactions. The next 100 were refused and not saved: Row 130: Unknown category.',
    )
    expect(alert).toHaveTextContent('The 150 left are still here')
    expect(screen.getByText('Import stopped: 100 of 250 imported')).toBeInTheDocument()
    expect(screen.getByText('150 rows ready')).toBeInTheDocument()
    expect(sizes(createTransactions)).toEqual([100, 100])

    refuse = false
    confirm()
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    expect((await screen.findAllByText('Imported the last 150 transactions, 250 in all')).length).toBeGreaterThan(0)
    expect(sizes(createTransactions)).toEqual([100, 100, 100, 50])
    // The first hundred went out once; the refused hundred went out again with the fifty after them, the rest and no more.
    const sent = descriptions(createTransactions)
    const named = (
      from: number,
      to: number,
    ) => Array.from({ length: to - from + 1 }, (_, i) => `Import ${from + i}`)
    expect(sent.slice(0, 100)).toEqual(named(1, 100))
    expect(sent.slice(200)).toEqual(named(101, 250))
  })

  it('warns that the request that failed may be there twice when the server did not say it refused it', async () => {
    let calls = 0
    const { container } = renderSection(() => {
      calls += 1
      return calls === 2 ? Promise.reject(new TypeError('Failed to fetch')) : Promise.resolve()
    })
    await chooseFile(container, csvOf(250))
    confirm()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('may or may not have been saved (Failed to fetch)')
    expect(alert).toHaveTextContent('Look in Transactions before you confirm again')
    expect(screen.getByText('150 rows ready')).toBeInTheDocument()
  })

  it('says which rows may have been saved when the first request gets no answer', async () => {
    const { container } = renderSection(() => Promise.reject(new TypeError('Failed to fetch')))
    await chooseFile(container, csvOf(250))
    confirm()
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The first 100 of 250 transactions may or may not have been saved (Failed to fetch).',
    )
    expect(screen.getByText('250 rows ready')).toBeInTheDocument()
  })

  it('leaves the rows as they were, and shows no notice, when the first request fails', async () => {
    const { container } = renderSection(() => Promise.reject(new ApiError('Row 7: Unknown category', 400)))
    await chooseFile(container, csvOf(250))
    confirm()
    expect(await screen.findByText('Row 7: Unknown category')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('250 rows ready')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Confirm import' })).toBeEnabled()
  })

  it('forgets what an earlier file did when another is chosen', async () => {
    let calls = 0
    const { container, createTransactions } = renderSection(() => {
      calls += 1
      return calls === 2 ? Promise.reject(new ApiError('nope', 400)) : Promise.resolve()
    })
    await chooseFile(container, csvOf(250))
    confirm()
    await screen.findByRole('alert')
    await chooseFile(container, csvOf(3))
    expect(screen.queryByRole('alert')).toBeNull()
    confirm()
    expect((await screen.findAllByText('Imported 3 transactions')).length).toBeGreaterThan(0)
    expect(sizes(createTransactions)).toEqual([100, 100, 3])
  })
})

describe('ImportDataSection, what a chosen file shows', () => {
  it('shows the result straight under the rows, above the guide, so it is seen without scrolling past the guide', async () => {
    const { container } = renderSection(() => Promise.resolve())
    await chooseFile(container, csvOf(3))
    const summary = await screen.findByText('3 rows ready')
    const guide = screen.getByText(/Set up your categories and accounts first/)
    expect(summary.compareDocumentPosition(guide) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('previews at most eight rows of a longer file', async () => {
    const { container } = renderSection(() => Promise.resolve())
    await chooseFile(container, csvOf(12))
    await screen.findByText('12 rows ready')
    expect(container.querySelectorAll('tbody tr')).toHaveLength(8)
  })

  it('ends with a line saying how many were imported, in the result', async () => {
    const { container } = renderSection(() => Promise.resolve())
    await chooseFile(container, csvOf(2))
    confirm()
    await waitFor(() =>
      expect(container.querySelector('section p:last-child')).toHaveTextContent('Imported 2 transactions'),
    )
  })
})
