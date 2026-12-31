import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '#src/data/apiClient.ts'
import type { NewTransaction } from '#src/domain/data/dataSource.ts'
import { chooseFile, csvOf, renderSection } from '#src/testing/importKit.tsx'
import { isReloadHeld } from '#src/ui/hooks/updateReloadHold.ts'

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

describe('ImportDataSection, a reload of the app', () => {
  it('is held back from a file being chosen until its rows are in, also once Settings is left', async () => {
    let release: () => void = () => undefined
    const { container, unmount, createTransactions } = renderSection(
      () => new Promise((resolve) => (release = resolve)),
    )
    expect(isReloadHeld()).toBe(false)
    await chooseFile(container, csvOf(150))
    expect(isReloadHeld()).toBe(true)
    confirm()
    await waitFor(() => expect(createTransactions).toHaveBeenCalledTimes(1))
    unmount()
    expect(isReloadHeld()).toBe(true)
    release()
    await waitFor(() => expect(createTransactions).toHaveBeenCalledTimes(2))
    expect(isReloadHeld()).toBe(true)
    release()
    await waitFor(() => expect(isReloadHeld()).toBe(false))
  })

  it('is held back by the rows an import that stopped has left', async () => {
    const { container, createTransactions } = renderSection(() => Promise.reject(new ApiError('No', 400)))
    await chooseFile(container, csvOf(5))
    confirm()
    await waitFor(() => expect(createTransactions).toHaveBeenCalledTimes(1))
    await screen.findByRole('button', { name: 'Confirm import' })
    expect(isReloadHeld()).toBe(true)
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

  it('says that confirming again adds nothing twice when the server did not say it refused it', async () => {
    let calls = 0
    const { container } = renderSection(() => {
      calls += 1
      return calls === 2 ? Promise.reject(new TypeError('Failed to fetch')) : Promise.resolve()
    })
    await chooseFile(container, csvOf(250))
    confirm()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('may or may not have been saved (Failed to fetch)')
    expect(alert).toHaveTextContent('Confirm again for the 150 left: none will be added twice.')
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

  it('names an investment, a withdrawal and a refund in the preview, since their amounts are in the text colour like spending', async () => {
    const { container } = renderSection(() => Promise.resolve())
    const csv = csvOf(4)
      .replace(',expense,100,', ',investment,100,')
      .replace(',expense,101,', ',investment,-101,')
      .replace(',expense,102,', ',refund,102,')
    await chooseFile(container, csv)
    await screen.findByText('4 rows ready')
    const amounts = [...container.querySelectorAll('tbody tr td:last-child')].map((cell) => cell.textContent)
    expect(amounts[0]).toMatch(/Invested$/)
    expect(amounts[1]).toMatch(/Withdrawn$/)
    expect(amounts[2]).toMatch(/Refund$/)
    expect(amounts[3]).not.toMatch(/Invested|Withdrawn|Refund/)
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

describe('ImportDataSection, lines of the file that were skipped', () => {
  it('warns before the import that importing the whole file again would add the rest twice', async () => {
    const { container } = renderSection(() => Promise.resolve())
    await chooseFile(container, csvOf(5, [2, 4]))
    await screen.findByText('3 rows ready · 2 skipped')
    expect(
      screen.getByText(
        'Fix the file first, or import now and then import only those lines. Importing the whole file again would add the other 3 twice.',
      ),
    ).toBeInTheDocument()
  })

  it('keeps the skipped lines in view once imported, with what to do about them', async () => {
    const { container } = renderSection(() => Promise.resolve())
    await chooseFile(container, csvOf(5, [2, 4]))
    confirm()
    expect(await screen.findByText('Imported 3 transactions.')).toBeInTheDocument()
    expect(screen.getByText('Skipped 2 lines:')).toBeInTheDocument()
    expect(screen.getByText('Line 3: Unknown category: No such category')).toBeInTheDocument()
    expect(screen.getByText('Line 5: Unknown category: No such category')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Fix those lines and import only them. Importing the whole file again would add the other 3 twice.',
      ),
    ).toBeInTheDocument()
    expect(container.textContent).toMatch(
      /Imported 3 transactions\.Skipped 2 lines:Line 3: .*Line 5: .*Fix those lines/,
    )
  })

  it('speaks of one line and one other row as such', async () => {
    const { container } = renderSection(() => Promise.resolve())
    await chooseFile(container, csvOf(2, [2]))
    expect(
      await screen.findByText(
        'Fix the file first, or import now and then import only that line. Importing the whole file again would add the other one twice.',
      ),
    ).toBeInTheDocument()
    confirm()
    expect(await screen.findByText('Skipped 1 line:')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Fix that line and import only it. Importing the whole file again would add the other one twice.',
      ),
    ).toBeInTheDocument()
  })

  it('names the first four of many skipped lines and counts the rest, before the import and after', async () => {
    const { container } = renderSection(() => Promise.resolve())
    await chooseFile(container, csvOf(12, [1, 2, 3, 4, 5, 6, 7]))
    expect(await screen.findByText('And 3 more lines')).toBeInTheDocument()
    confirm()
    await screen.findByText('Skipped 7 lines:')
    expect(container.querySelectorAll('li')).toHaveLength(5)
    expect(screen.getByText('And 3 more lines')).toBeInTheDocument()
  })

  it('says nothing of a second import when no row could be read', async () => {
    const { container } = renderSection(() => Promise.resolve())
    await chooseFile(container, csvOf(2, [1, 2]))
    await screen.findByText('0 rows ready · 2 skipped')
    expect(screen.queryByText(/Importing the whole file again/)).toBeNull()
  })

  it('forgets the skipped lines when another file is chosen', async () => {
    const { container } = renderSection(() => Promise.resolve())
    await chooseFile(container, csvOf(5, [2, 4]))
    confirm()
    await screen.findByText('Skipped 2 lines:')
    await chooseFile(container, csvOf(2))
    await screen.findByText('2 rows ready')
    expect(screen.queryByText(/Skipped|Line \d/)).toBeNull()
  })

  it('says the plain words, with no warning, when every line was imported', async () => {
    const { container } = renderSection(() => Promise.resolve())
    await chooseFile(container, csvOf(2))
    confirm()
    await screen.findAllByText('Imported 2 transactions')
    expect(screen.queryByText(/Skipped|Importing the whole file again/)).toBeNull()
  })
})

describe('ImportDataSection, one of a thing', () => {
  it('speaks of one row and one transaction in the singular', async () => {
    const { container } = renderSection(() => Promise.resolve())
    await chooseFile(container, csvOf(1))
    expect(await screen.findByText('1 row ready')).toBeInTheDocument()
    confirm()
    expect((await screen.findAllByText('Imported 1 transaction')).length).toBeGreaterThan(0)
  })

  it('counts one more row past the eight it previews as one', async () => {
    const { container } = renderSection(() => Promise.resolve())
    await chooseFile(container, csvOf(9))
    expect(await screen.findByText('+ 1 more row')).toBeInTheDocument()
  })
})

describe('ImportDataSection, room on a narrow phone', () => {
  // jsdom does no layout, so the rules that keep the card's words inside it are read from the stylesheet.
  const css = readFileSync(resolve(process.cwd(), 'src/ui/settings/ImportDataSection.module.css'), 'utf8')
  const rule = (
    selector: string,
    within = css,
  ): string => {
    const at = within.indexOf(`${selector} {`)
    return at < 0 ? '' : within.slice(at, within.indexOf('}', at))
  }

  it('wraps a skipped line anywhere, so a long value with no spaces stays inside the card', () => {
    expect(rule('.errors')).toContain('overflow-wrap: anywhere')
  })

  it('keeps a preview date whole, and puts each row on two lines when three columns do not fit', () => {
    expect(rule('.preview td:first-child')).toContain('white-space: nowrap')
    const narrow = css.slice(css.indexOf('@container (max-width: 16rem)'))
    expect(rule('.preview tr', narrow)).toContain('display: grid')
  })

  it('stays a table to a screen reader when its rows are laid out as a grid', async () => {
    const { container } = renderSection(() => Promise.resolve())
    await chooseFile(container, csvOf(2))
    await screen.findByText('2 rows ready')
    expect(screen.getByRole('table')).toBeInTheDocument()
    expect(screen.getAllByRole('row')).toHaveLength(3)
    expect(screen.getAllByRole('cell')).toHaveLength(6)
  })
})
