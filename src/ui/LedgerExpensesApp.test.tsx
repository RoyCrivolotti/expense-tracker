import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../data/apiClient'
import { apiDataSource } from '../data/apiDataSource'
import type { ExpenseDataSource, LedgerSource } from '../data/dataSource'
import { holdParts } from '../data/ledgerHold'
import { readLedgerParts } from '../data/ledgerLoader'
import { loadLedgerSnapshot, saveLedgerSnapshot } from '../data/ledgerSnapshot'
import { allGroupsGranted } from '../domain/accessGroups'
import { MAX_ROWS_PER_REQUEST } from '../domain/data/ledgerParts'
import { HOLD_IN_FULL_ROWS, HYDRATED_DATA_MONTHS } from '../domain/ledger'
import type { ExpenseDataset } from '../domain/types'
import { type FakeIndexedDb, installFakeIndexedDb } from '../testing/fakeIndexedDb'
import { type TestSource, memorySource } from '../testing/ledgerSource'
import { syntheticLedger } from '../testing/syntheticLedger'
import { patchAfterFlagDelete } from './referencePatches'
import { ExpensesAppView } from './ExpensesApp'
import { LedgerExpensesApp } from './LedgerExpensesApp'
import { ToastProvider } from './hooks/ToastProvider'

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  })
})

const dataset = syntheticLedger({ months: 8, perMonth: 8, seed: 6 })
/** More months with data than a window holds as rows. */
const long = syntheticLedger({ months: HYDRATED_DATA_MONTHS + 11, perMonth: 8, seed: 6 })

/** A source that serves the dataset in parts. */
function servingSource(data: ExpenseDataset = dataset): TestSource & ExpenseDataSource {
  const parts = memorySource(data)
  return Object.assign(parts, { canWrite: false })
}

function renderApp(
  source: LedgerSource,
  accountEmail?: string,
) {
  return render(
    <ToastProvider>
      <LedgerExpensesApp
        source={source}
        view={ExpensesAppView}
        hubGrants={allGroupsGranted()}
        {...(accountEmail ? { accountEmail } : {})}
      />
    </ToastProvider>,
  )
}

describe('LedgerExpensesApp', () => {
  it('shows the app over the ledger, without reading the dataset', async () => {
    const source = servingSource()
    renderApp(source)
    await screen.findByText('Recent activity')
    expect(source.calls.filter((c) => c === 'reference')).toHaveLength(1)
  })

  // Every ledger is a window, so the size that used to decide between the two no longer changes how it opens.
  it.each([HOLD_IN_FULL_ROWS, HOLD_IN_FULL_ROWS + 1])('opens a ledger of %i rows as a window', async (rowCount) => {
    const source = servingSource()
    const read = source.readReferencePart.bind(source)
    source.readReferencePart = async () => ({ ...(await read()), rowCount })
    renderApp(source)
    await screen.findByText('Recent activity')
    // A window's Dashboard reads its recent activity from the server; one held in full lists its own rows.
    await waitFor(() => expect(source.calls).toContain('page'))
  })
})

describe('LedgerExpensesApp, the source the view writes to', () => {
  /** Renders the app over `source` with a view that only says which source it was given. */
  async function sourceGiven(source: LedgerSource): Promise<ExpenseDataSource | undefined> {
    let given: ExpenseDataSource | undefined
    const view = ((props: { source: ExpenseDataSource }) => {
      given = props.source
      return <p>the view</p>
    }) as unknown as typeof ExpensesAppView
    render(
      <ToastProvider>
        <LedgerExpensesApp source={source} view={view} hubGrants={allGroupsGranted()} />
      </ToastProvider>,
    )
    await screen.findByText('the view')
    return given
  }

  it('is the source it was handed, unless that is the API', async () => {
    const source = servingSource()
    expect(await sourceGiven(source)).toBe(source)
  })

  it('is the API with the bulk writes that split a list longer than a request, and edit on a filter', async () => {
    // The API's reads are served from memory, so that the app opens; its writes are the ones under test.
    const served = memorySource(dataset)
    const original = { ...apiDataSource }
    Object.assign(apiDataSource, served)
    try {
      const given = await sourceGiven(apiDataSource)
      expect(given).not.toBe(apiDataSource)
      expect(Object.keys(given ?? {})).toEqual(
        expect.arrayContaining(['updateMatchingTransactions', 'addLabelsToTransactions']),
      )
      expect('updateMatchingTransactions' in apiDataSource).toBe(false)
    } finally {
      for (const key of Object.keys(served)) {
        if (key in original) Object.assign(apiDataSource, { [key]: original[key as keyof typeof original] })
        else Reflect.deleteProperty(apiDataSource, key)
      }
    }
  })
})

describe('LedgerExpensesApp, a ledger that changes while it is open', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  /** A view that records what the screens were given, and keeps the handles to refresh and to write. */
  function watched() {
    const seen: Array<number | undefined> = []
    const handle: { data?: Parameters<typeof ExpensesAppView>[0]['data'] } = {}
    const view: typeof ExpensesAppView = (props) => {
      handle.data = props.data
      seen.push(props.data.model?.dataset.transactions.length)
      return <ExpensesAppView {...props} />
    }
    return { seen, handle, view }
  }

  function renderWatched(
    source: LedgerSource,
    view: typeof ExpensesAppView,
  ) {
    return render(
      <ToastProvider>
        <LedgerExpensesApp source={source} view={view} hubGrants={allGroupsGranted()} />
      </ToastProvider>,
    )
  }

  it('is a window from the first read, whatever its size, and goes on as one after a refresh', async () => {
    const source = servingSource(long)
    const { seen, handle, view } = watched()
    renderWatched(source, view)
    await screen.findByText('Recent activity')
    expect(seen.at(-1)).toBeLessThan(long.transactions.length)
    expect(handle.data!.model!.sums).toBeDefined()
    const read = source.readReferencePart.bind(source)
    source.readReferencePart = async () => ({ ...(await read()), rowCount: HOLD_IN_FULL_ROWS + 1 })
    act(() => handle.data!.reload())
    await waitFor(() => expect(source.calls.filter((call) => call === 'reference')).toHaveLength(2))
    await waitFor(() => expect(handle.data!.refreshing).toBe(false))
    expect(handle.data!.model!.sums).toBeDefined()
  })

  it('tells the user, with a way to read again, when a read in the background fails', async () => {
    const source = servingSource(long)
    const { handle, view } = watched()
    renderWatched(source, view)
    await screen.findByText('Recent activity')
    const read = source.readReferencePart.bind(source)
    source.readReferencePart = () => Promise.reject(new Error('down'))
    const flagId = handle.data!.model!.dataset.flags[0]!.id
    act(() => handle.data!.applyPatch((d) => patchAfterFlagDelete(d, flagId)))
    await screen.findByText('Some figures may be out of date.')
    source.readReferencePart = read
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await screen.findByText('Updated')
    await waitFor(() => expect(handle.data!.backgroundError).toBeNull())
  })
})

describe('LedgerExpensesApp, the Transactions tab', () => {
  type Served = ReturnType<typeof servingSource>
  const pages = (source: Served) => source.calls.filter((c) => c === 'page').length

  async function onTransactions(source: Served) {
    renderApp(source)
    await screen.findByText('Recent activity')
    fireEvent.click(screen.getAllByRole('button', { name: 'Transactions' })[0]!)
    return screen.findByPlaceholderText(/Search description/)
  }

  it('lists the month from a page read from the server, with its count and net spend, not from the rows it holds', async () => {
    const source = servingSource()
    await onTransactions(source)
    await waitFor(() => expect(pages(source)).toBeGreaterThan(0))
    await screen.findByText(/\d+ items?$/)
    await waitFor(() => expect(source.calls).toContain('summary'))
  })

  it('reads once for a burst of keys in the search box, after the text has held still', async () => {
    const source = servingSource()
    const search = await onTransactions(source)
    await waitFor(() => expect(pages(source)).toBeGreaterThan(0))
    await waitFor(() => expect(source.calls).toContain('summary'))
    const before = pages(source)
    for (const text of ['c', 'co', 'cof', 'coff']) fireEvent.change(search, { target: { value: text } })
    expect(pages(source)).toBe(before)
    await waitFor(() => expect(pages(source)).toBe(before + 1))
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(pages(source)).toBe(before + 1)
  })

  it('shows what the first page of a search holds, and the rows of the filter before it cleared', async () => {
    const source = servingSource()
    const search = await onTransactions(source)
    await waitFor(() => expect(pages(source)).toBeGreaterThan(0))
    fireEvent.change(search, { target: { value: 'zzz no such description' } })
    await screen.findByText(/No transactions match these filters/)
    fireEvent.change(search, { target: { value: '' } })
    await waitFor(() => expect(screen.queryByText(/No transactions match these filters/)).toBeNull())
  })
})

describe('LedgerExpensesApp, offline', () => {
  let fake: FakeIndexedDb

  beforeEach(() => {
    fake = installFakeIndexedDb()
  })

  afterEach(() => {
    fake.uninstall()
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true })
  })

  async function snapshotFor(owner: string) {
    const held = holdParts(await readLedgerParts(memorySource(dataset)))
    await saveLedgerSnapshot(owner, held, held.months.at(-1)!)
  }

  it('shows the owner’s snapshot, reading nothing, when the browser is offline', async () => {
    await snapshotFor('alex@example.com')
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false })
    const source = servingSource()
    renderApp(source, 'alex@example.com')
    await screen.findByText('Recent activity')
    expect(source.calls).toEqual([])
  })

  it('opens on the only snapshot when it holds a window, offline', async () => {
    const held = holdParts(
      await readLedgerParts(memorySource(long), { policy: { fullBelowRows: 0, dataMonths: HYDRATED_DATA_MONTHS } }),
    )
    expect(held.cells).not.toBeNull()
    await saveLedgerSnapshot('alex@example.com', held, held.months.at(-1)!)
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false })
    const source = servingSource()
    renderApp(source, 'alex@example.com')
    await screen.findByText('Recent activity')
    // Not even the Dashboard's recent activity, which a window reads from the server online.
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(source.calls).toEqual([])
  })

  it('says so when offline with no snapshot of this owner’s, and Try again opens the ledger once online', async () => {
    await snapshotFor('sam@example.com')
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false })
    const source = servingSource()
    renderApp(source, 'alex@example.com')
    await screen.findByText('You are offline and no saved data is available.')
    expect(source.calls).toEqual([])
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true })
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByText('Recent activity')
  })

  it('shows the owner’s snapshot when the reference cannot be read', async () => {
    await snapshotFor('alex@example.com')
    const source = servingSource()
    source.readReferencePart = () => Promise.reject(new Error('down'))
    renderApp(source, 'alex@example.com')
    await screen.findByText('Recent activity')
  })

  it('reads the reference once to open, and once more for each Try again', async () => {
    const source = servingSource()
    const read = source.readReferencePart.bind(source)
    source.readReferencePart = () => {
      source.calls.push('reference')
      return Promise.reject(new Error('down'))
    }
    renderApp(source, 'alex@example.com')
    const retry = await screen.findByRole('button', { name: 'Try again' })
    expect(source.calls).toEqual(['reference'])
    source.readReferencePart = read
    fireEvent.click(retry)
    await screen.findByText('Recent activity')
    expect(source.calls.filter((call) => call === 'reference')).toHaveLength(2)
  })

  it('asks who is signed in on Try again, while the server has not said', async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false })
    const confirm = vi.fn(() => Promise.resolve(false))
    render(
      <ToastProvider>
        <LedgerExpensesApp
          source={servingSource()}
          view={ExpensesAppView}
          hubGrants={allGroupsGranted()}
          accountEmail="alex@example.com"
          standIn={{ confirm }}
        />
      </ToastProvider>,
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(confirm).toHaveBeenCalledTimes(1)
  })

  it.each([401, 403])('shows nothing and forgets the snapshot when the server answers %i', async (status) => {
    await snapshotFor('alex@example.com')
    const source = servingSource()
    source.readReferencePart = () => Promise.reject(new ApiError('Refused', status))
    renderApp(source, 'alex@example.com')
    await screen.findByText('Refused.')
    expect(screen.queryByText('Recent activity')).toBeNull()
    await waitFor(async () => expect(await loadLedgerSnapshot('alex@example.com')).toBeNull())
  })
})

describe('LedgerExpensesApp, a ledger it cannot open', () => {
  const REFUSAL =
    'March 2027 has more than 5,000 transactions, and the app can read at most 5,000 in one month. Nothing is lost. To open it again, restore the last backup from before they were added.'

  /** Serves `dataset` with one month as large as a month that cannot be read. */
  function growMarch(source: ReturnType<typeof servingSource>) {
    const read = source.readReferencePart.bind(source)
    source.readReferencePart = async () => {
      const reference = await read()
      return {
        ...reference,
        months: [...reference.months, '2027-03'],
        rowsPerMonth: { ...reference.rowsPerMonth, '2027-03': MAX_ROWS_PER_REQUEST + 1 },
      }
    }
  }

  it('says why when the reference cannot be read and nothing is saved, and Try again reads it again', async () => {
    const source = servingSource()
    const read = source.readReferencePart.bind(source)
    source.readReferencePart = () => Promise.reject(new Error('down'))
    renderApp(source)
    const alert = await screen.findByRole('alert')
    expect(within(alert).getByRole('heading', { name: "Couldn't load expense data" })).toBeInTheDocument()
    expect(within(alert).getByText('down.')).toBeInTheDocument()
    source.readReferencePart = read
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByText('Recent activity')
  })

  it('names the month that is too large to read, and opens nothing', async () => {
    const source = servingSource()
    growMarch(source)
    renderApp(source)
    await screen.findByRole('heading', { name: "Can't open this ledger" })
    expect(screen.getByText(REFUSAL)).toBeTruthy()
  })

  it('reads none of that ledger’s rows, and leaves a copy saved before the month grew on the device', async () => {
    const fake = installFakeIndexedDb()
    try {
      const held = holdParts(await readLedgerParts(memorySource(dataset)))
      await saveLedgerSnapshot('alex@example.com', held, held.months.at(-1)!)
      const source = servingSource()
      growMarch(source)
      renderApp(source, 'alex@example.com')
      await screen.findByText(REFUSAL)
      expect(screen.queryByText('Recent activity')).toBeNull()
      expect(source.calls).toEqual(['reference'])
      expect(await loadLedgerSnapshot('alex@example.com')).not.toBeNull()
    } finally {
      fake.uninstall()
    }
  })

  it('names that month too when it is Try again that finds it', async () => {
    const source = servingSource()
    const read = source.readReferencePart.bind(source)
    source.readReferencePart = () => Promise.reject(new Error('down'))
    renderApp(source)
    const retry = await screen.findByRole('button', { name: 'Try again' })
    source.readReferencePart = read
    growMarch(source)
    fireEvent.click(retry)
    await screen.findByText(REFUSAL)
  })

  it('stays open when a month outgrows the bound meanwhile, reports the refresh, and refuses at the next start', async () => {
    const source = servingSource()
    let reload: () => void = () => undefined
    const view: typeof ExpensesAppView = (props) => {
      reload = props.data.reload
      return (
        <>
          <p>refresh: {String(props.data.refreshOutcome)}</p>
          <ExpensesAppView {...props} />
        </>
      )
    }
    const app = () => (
      <ToastProvider>
        <LedgerExpensesApp source={source} view={view} hubGrants={allGroupsGranted()} />
      </ToastProvider>
    )
    const open = render(app())
    await screen.findByText('Recent activity')
    growMarch(source)
    act(() => reload())
    await screen.findByText('refresh: fail')
    expect(screen.getByText('Recent activity')).toBeTruthy()
    open.unmount()
    render(app())
    await screen.findByText(REFUSAL)
  })
})
