import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TransactionPager } from '../data/transactionPager'
import { summaryOf } from '../domain/data/transactionQueryOf'
import { computeCashReconciliation } from '../domain/engine/cashReconciliation'
import { filteredStatementPayments } from '../domain/engine/pagedListRows'
import { buildTransactionListRows } from '../domain/engine/transactionListRows'
import { filterTransactions, type TxnFilter } from '../domain/engine/transactions'
import type { ExpenseDataset } from '../domain/types'
import { memorySource, type TestSource } from '../testing/ledgerSource'
import { randomLedger } from '../testing/randomLedger'
import { syntheticLedger } from '../testing/syntheticLedger'
import { buildExpenseModel } from './buildExpenseModel'
import { ConnectivityContext } from './hooks/connectivityContext'
import { pagedListOf } from './pagedTransactionList'
import { OFFLINE_LIST_WORDS } from './tabs/offlineWindowNotes'
import type { ListView } from './transactionListView'
import type { ExpenseModel } from './useExpenseData'

/** Calls the observer back as the browser would, when the end of the rows comes near the screen. */
class FakeObserver {
  static live: FakeObserver[] = []
  private readonly callback: (entries: Array<{ isIntersecting: boolean }>) => void
  constructor(callback: (entries: Array<{ isIntersecting: boolean }>) => void) {
    this.callback = callback
  }
  observe() {
    FakeObserver.live.push(this)
  }
  disconnect() {
    FakeObserver.live = FakeObserver.live.filter((o) => o !== this)
  }
  static nearScreen() {
    for (const observer of [...FakeObserver.live]) observer.callback([{ isIntersecting: true }])
  }
}

const ledger: ExpenseDataset = randomLedger(2)
const ids = (view: ListView) => view.results.map((t) => t.id)

function Harness({
  model,
  filter,
  onView,
}: {
  model: ExpenseModel
  filter: TxnFilter
  onView: (view: ListView) => void
}) {
  const view = model.pagedList!.useList(model, filter)
  onView(view)
  return <div data-testid="footer">{view.footer}</div>
}

function mount(
  source: TestSource,
  filter: TxnFilter = {},
  options: { limit?: number; readOnly?: boolean; barred?: boolean; saved?: string[] } = {},
) {
  const { barred = false } = options
  const pager = new TransactionPager(source, { limit: options.limit ?? 25 })
  const model = {
    ...buildExpenseModel(source.dataset),
    pagedList: pagedListOf(pager),
    ...(options.saved ? { savedMonths: new Set(options.saved) } : {}),
  }
  const views: ListView[] = []
  const tree = (
    f: TxnFilter,
    readOnly = options.readOnly ?? false,
  ) => (
    <ConnectivityContext.Provider value={{ online: !readOnly, onCopy: readOnly, readOnly: readOnly || barred, barred }}>
      <Harness model={model} filter={f} onView={(view) => views.push(view)} />
    </ConnectivityContext.Provider>
  )
  const view = render(tree(filter))
  return {
    pager,
    model,
    views,
    last: () => views.at(-1)!,
    rerender: (f: TxnFilter) => view.rerender(tree(f)),
    /** The server's rows have replaced the copy, or the connection is back: the list may read its pages. */
    goLive: (f: TxnFilter) => view.rerender(tree(f, false)),
    goReadOnly: (f: TxnFilter) => view.rerender(tree(f, true)),
  }
}

beforeEach(() => {
  FakeObserver.live = []
  vi.stubGlobal('IntersectionObserver', FakeObserver)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the paged list the Transactions tab reads in ledger mode', () => {
  it('is loading until the first page comes, then lists it with the count and net spend of the whole filter', async () => {
    const source = memorySource(ledger)
    const { last } = mount(source)
    expect(last()).toMatchObject({ loading: true, listRows: [], capped: true })
    await waitFor(() => expect(last().results.length).toBe(25))
    expect(last().loading).toBe(false)
    const whole = summaryOf(ledger.transactions, {})
    await waitFor(() => expect(last().totalCents).toBe(whole.netSpendCents))
    const payments = filteredStatementPayments(
      ledger.accountStatements,
      computeCashReconciliation(ledger.transactions, ledger.accounts, ledger.settings, ledger.cashActuals),
      ledger.accounts,
      ledger.settings,
      {},
    )
    expect(last().capped).toBe(whole.capped)
    expect(last().count).toBe(whole.count + (whole.capped ? 0 : payments.length))
  })

  it('says a thousand and more, not a count, when the summary stopped counting', async () => {
    const source = memorySource(ledger)
    source.readTransactionSummary = () =>
      Promise.resolve({ revision: 'r', count: 1000, capped: true, netSpendCents: -123_400 })
    const { last } = mount(source)
    await waitFor(() => expect(last()).toMatchObject({ count: 1000, capped: true, totalCents: -123_400 }))
  })

  it('is the engine list once every page has been read, statement payments included', async () => {
    const source = memorySource(ledger)
    const { last } = mount(source, { month: ledger.transactions[0]!.budgetMonth }, { limit: 7 })
    const filter = { month: ledger.transactions[0]!.budgetMonth }
    await waitFor(() => {
      act(() => FakeObserver.nearScreen())
      expect(last().capped).toBe(false)
    })
    const reference = buildTransactionListRows(
      ledger.transactions,
      filter,
      ledger.accountStatements,
      computeCashReconciliation(ledger.transactions, ledger.accounts, ledger.settings, ledger.cashActuals),
      ledger.accounts,
      ledger.settings,
    )
    const keys = (rows: ListView['listRows']) => rows.map((r) => (r.kind === 'transaction' ? r.txn.id : r.key))
    await waitFor(() => expect(keys(last().listRows)).toEqual(keys(reference)))
    expect(last().count).toBe(reference.length)
  })

  it("hands the screen's filter to the pager, and reads the rows of the new one when it changes", async () => {
    const source = memorySource(ledger)
    const { last, rerender } = mount(source, { status: 'posted' })
    await waitFor(() =>
      expect(ids(last())).toEqual(
        filterTransactions(ledger.transactions, { status: 'posted' })
          .slice(0, 25)
          .map((t) => t.id),
      ),
    )
    rerender({ status: 'forecast' })
    await waitFor(() =>
      expect(ids(last())).toEqual(
        filterTransactions(ledger.transactions, { status: 'forecast' })
          .slice(0, 25)
          .map((t) => t.id),
      ),
    )
  })

  it('has no rows, and is not loading, when the filter matches nothing', async () => {
    const source = memorySource(ledger)
    const { last } = mount(source, { query: 'no description here' })
    await waitFor(() => expect(last()).toMatchObject({ loading: false, count: 0, capped: false }))
    expect(last().listRows).toEqual(expect.not.arrayContaining([expect.objectContaining({ kind: 'transaction' })]))
  })

  it('lists what the model holds, and reads nothing, while it is read-only', () => {
    const source = memorySource(ledger)
    const { last } = mount(source, { month: ledger.transactions[0]!.budgetMonth }, { readOnly: true })
    const held = filterTransactions(ledger.transactions, { month: ledger.transactions[0]!.budgetMonth })
    expect(ids(last())).toEqual(held.map((t) => t.id))
    expect(last().footer).toBeUndefined()
    expect(source.calls).toEqual([])
  })

  it('reads its pages for an account that may not write: only a copy has nothing more to read', async () => {
    const source = memorySource(ledger)
    const { last, rerender } = mount(source, {}, { barred: true })
    await waitFor(() => expect(last().results.length).toBe(25))
    const month = ledger.transactions[0]!.budgetMonth
    rerender({ month })
    await waitFor(() => expect(last()).toMatchObject({ stale: false, loading: false }))
    expect(last().results.every((row) => row.budgetMonth === month)).toBe(true)
    expect(last().footer).toBeDefined()
  })

  describe('when a read-only list may read its pages', () => {
    const month = ledger.transactions[0]!.budgetMonth
    const held = filterTransactions(ledger.transactions, { month }).map((t) => t.id)

    it('goes on listing the rows held until the first page has come, and never an empty list in between', async () => {
      const source = memorySource(ledger)
      const { views, last, goLive } = mount(source, { month }, { readOnly: true })
      const from = views.length
      goLive({ month })
      await waitFor(() => expect(last().footer).toBeDefined())

      const since = views.slice(from)
      expect(since.map((view) => ids(view).length)).toEqual(since.map(() => held.length))
      expect(since.some((view) => view.loading)).toBe(false)
      // The rows held first (no footer), and then the page that was read.
      expect(since[0]!.footer).toBeUndefined()
      expect(source.calls).toContain('page')
      expect(ids(last())).toEqual(held)
    })

    describe('with more rows held than a page brings', () => {
      const scrolledTo = (y: number) => Object.defineProperty(window, 'scrollY', { configurable: true, value: y })
      afterEach(() => scrolledTo(0))
      const limit = 2
      const pagesOf = (source: TestSource) => source.calls.filter((call) => call === 'page').length

      it('gives way to the first page for a reader at the top, where nothing above them can change', async () => {
        expect(held.length).toBeGreaterThan(2 * limit)
        const source = memorySource(ledger)
        const { last, goLive } = mount(source, { month }, { readOnly: true, limit })
        goLive({ month })
        await waitFor(() => expect(last().footer).toBeDefined())
        expect(ids(last())).toEqual(held.slice(0, limit))
        expect(pagesOf(source)).toBe(1)
      })

      it('goes on listing the rows held for a reader down the list, and reads pages until they reach as far', async () => {
        scrolledTo(900)
        const source = memorySource(ledger)
        const { views, last, goLive } = mount(source, { month }, { readOnly: true, limit })
        const from = views.length
        goLive({ month })
        await waitFor(() => expect(last().footer).toBeDefined())

        // Never a list shorter than the one the reader was down, and no page asked for by the end of the list.
        expect(views.slice(from).every((view) => ids(view).length >= held.length)).toBe(true)
        expect(ids(last())).toEqual(held)
        expect(pagesOf(source)).toBe(Math.ceil(held.length / limit))
      })

      it('gives way to the pages read so far when one cannot be read, which then say so', async () => {
        scrolledTo(900)
        const source = memorySource(ledger)
        const read = source.readTransactionPage.bind(source)
        source.readTransactionPage = vi.fn().mockImplementationOnce(read).mockRejectedValue(new Error('down'))
        const { last, goLive } = mount(source, { month }, { readOnly: true, limit })
        goLive({ month })
        await waitFor(() => expect(last().footer).toBeDefined())
        expect(ids(last())).toEqual(held.slice(0, limit))
      })

      it('follows a reader no further than 500 rows down', async () => {
        scrolledTo(900)
        const long = syntheticLedger({ months: 1, perMonth: 620, seed: 4 })
        const source = memorySource(long)
        const only = long.transactions[0]!.budgetMonth
        const { last, goLive } = mount(source, { month: only }, { readOnly: true, limit: 100 })
        expect(ids(last()).length).toBeGreaterThan(600)
        goLive({ month: only })
        await waitFor(() => expect(last().footer).toBeDefined())
        expect(ids(last())).toHaveLength(500)
        expect(pagesOf(source)).toBe(5)
      })
    })

    it('lists the rows held again when nothing can be read any more', async () => {
      const source = memorySource(ledger)
      const { last, goLive, goReadOnly } = mount(source, { month }, { readOnly: true })
      goLive({ month })
      await waitFor(() => expect(last().footer).toBeDefined())
      goReadOnly({ month })
      expect(last().footer).toBeUndefined()
      expect(ids(last())).toEqual(held)
    })

    it('says the first page failed, in place of the rows held, when it did', async () => {
      const source = memorySource(ledger)
      source.readTransactionPage = () => Promise.reject(new Error('down'))
      const { last, goLive } = mount(source, { month }, { readOnly: true })
      goLive({ month })
      await waitFor(() => expect(last().failed).toBeDefined())
    })
  })
})

describe('the paged list offline, over a window that has only some months saved', () => {
  const [saved, other] = [ledger.transactions[0]!.budgetMonth, '2001-01']

  it('says a month that is not saved has no rows here, in place of an empty list, and how many months are saved', () => {
    const unsaved = [...new Set(ledger.transactions.map((t) => t.budgetMonth))].find((m) => m !== saved)!
    const filter = { month: unsaved, query: 'no description here' }
    const { last } = mount(memorySource(ledger), filter, { readOnly: true, saved: [saved, '2026-01'] })
    expect(ids(last())).toEqual([])
    expect(screen.getByTestId('footer')).toHaveTextContent('Showing the 2 months available offline.')
    render(<>{last().failed}</>)
    expect(screen.getByText(OFFLINE_LIST_WORDS.month)).toBeInTheDocument()
  })

  it('lists a saved month, with only the count of months saved under it, and says nothing for a range of dates', () => {
    const month = mount(memorySource(ledger), { month: saved }, { readOnly: true, saved: [saved] })
    expect(ids(month.last()).length).toBeGreaterThan(0)
    expect(month.last().failed).toBeUndefined()
    const dates = mount(
      memorySource(ledger),
      { month: other, dateFrom: '2001-01-01', dateTo: '2001-01-31' },
      { readOnly: true, saved: [saved] },
    )
    expect(dates.last().failed).toBeUndefined()
    expect(screen.getAllByTestId('footer').at(-1)).toHaveTextContent('Showing the 1 month available offline.')
  })

  const months = [...new Set(ledger.transactions.map((t) => t.budgetMonth))].sort()
  const [first, second] = [months[0]!, months[1]!]

  it('says a month that is not saved is not, above the rows it keeps, and gives no count or net spend for it', () => {
    const { last } = mount(memorySource(ledger), { month: first }, { readOnly: true, saved: [second] })
    expect(ids(last()).length).toBeGreaterThan(0)
    expect(last()).toMatchObject({ count: null, totalCents: null })
    render(<>{last().notice}</>)
    expect(screen.getByText(OFFLINE_LIST_WORDS.month)).toBeInTheDocument()
  })

  it.each([
    ['a range of dates', { dateFrom: `${first}-01`, dateTo: `${second}-28` }],
    ['the last months, ending in a saved one', { dateFrom: `${first}-01`, dateTo: `${second}-28`, month: second }],
    ['every date', {}],
    ['a search over every date', { query: 'a' }],
  ])('says %s reaches months not saved, and gives no count or net spend', (_name, filter) => {
    const { last } = mount(memorySource(ledger), filter, { readOnly: true, saved: [second] })
    expect(last()).toMatchObject({ count: null, totalCents: null })
    render(<>{last().failed}</>)
    expect(screen.getByText(OFFLINE_LIST_WORDS.range)).toBeInTheDocument()
  })

  it('gives the count and net spend of a range whose months are all saved', () => {
    const { last } = mount(
      memorySource(ledger),
      { dateFrom: `${second}-01`, dateTo: `${second}-28` },
      {
        readOnly: true,
        saved: months.slice(1),
      },
    )
    expect(last().count).not.toBeNull()
    expect(last().notice).toBeUndefined()
  })

  it('has no such notes for a model that holds every row', () => {
    const { last } = mount(memorySource(ledger), { month: saved }, { readOnly: true })
    expect(last().footer).toBeUndefined()
  })
})

describe('the footer under the paged list', () => {
  it('reads the next page when the end of the rows comes near the screen, and not before', async () => {
    const source = memorySource(ledger)
    const { last } = mount(source, {}, { limit: 20 })
    await waitFor(() => expect(last().results).toHaveLength(20))
    expect(source.calls.filter((c) => c === 'page')).toHaveLength(1)
    act(() => FakeObserver.nearScreen())
    await waitFor(() => expect(last().results).toHaveLength(40))
    expect(source.calls.filter((c) => c === 'page')).toHaveLength(2)
  })

  it('says it is loading while a page is on its way, and offers to try again when one failed, without trying by itself', async () => {
    const source = memorySource(ledger)
    const read = source.readTransactionPage.bind(source)
    let failures = 1
    source.readTransactionPage = (
      filter,
      request,
    ) => {
      if (request?.cursor && failures-- > 0) return Promise.reject(new Error('offline'))
      return read(filter, request)
    }
    const { last } = mount(source, {}, { limit: 20 })
    await waitFor(() => expect(last().results).toHaveLength(20))
    act(() => FakeObserver.nearScreen())
    await screen.findByRole('button', { name: /try again/i })
    const pageCalls = source.calls.filter((c) => c === 'page').length
    act(() => FakeObserver.nearScreen())
    await act(() => Promise.resolve())
    expect(source.calls.filter((c) => c === 'page')).toHaveLength(pageCalls)
    fireEvent.click(screen.getByRole('button', { name: /try again/i }))
    await waitFor(() => expect(last().results).toHaveLength(40))
    expect(screen.queryByRole('button', { name: /try again/i })).toBeNull()
  })

  it('stops watching once the last page has come', async () => {
    const source = memorySource(ledger)
    const { last } = mount(source, { month: ledger.transactions[0]!.budgetMonth }, { limit: 200 })
    await waitFor(() => expect(last().capped).toBe(false))
    expect(FakeObserver.live).toHaveLength(0)
  })
})
