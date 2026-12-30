import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { PagerState, TransactionPager } from '../data/transactionPager'
import { computeCashReconciliation } from '../domain/engine/cashReconciliation'
import { filteredStatementPayments, pagedListRows } from '../domain/engine/pagedListRows'
import { netSpendCents, type TxnFilter } from '../domain/engine/transactions'
import { useConnectivityState } from './hooks/useConnectivityState'
import { sumsOf } from './modelSums'
import { usePagedSelection } from './pagedSelection'
import { ListFailed, PagedListFooter } from './PagedListFooter'
import { offlineWindowNotes } from './tabs/offlineWindowNotes'
import { listOfHeldRows } from './tabs/useTransactionsTabState'
import type { ListView, PagedList } from './transactionListView'
import type { ExpenseModel } from './expenseModel'

type Figures = Pick<ListView, 'count' | 'capped' | 'totalCents' | 'totalsStale'>

/** How many rows match: null with nothing read and no figures, a lower bound when only part of the list was read. */
function countOf(
  { rows, summary }: PagerState,
  own: boolean,
  payments: number,
): number | null {
  if (!own && !summary && rows.length === 0) return null
  return own || !summary ? rows.length + payments : summary.count + (summary.capped ? 0 : payments)
}

/**
 * What the header says. A list that has been read to its end adds up exactly, whatever the summary says. Before
 * that the summary's figures stand, and a count that stopped is a bound. Figures read for the filter before this
 * one stay, marked, until the new ones come; with none at all the count is what has been read so far, as a bound,
 * and there is no net spend to give. With no row and no figures there is no count either, and the header says so.
 */
function figuresOf(
  state: PagerState,
  payments: number,
): Figures {
  const { rows, complete, stale, summary, summaryStale } = state
  const own = complete && !stale
  const held = rows as ListView['results']
  return {
    count: countOf(state, own, payments),
    capped: !own && (summary ? summary.capped : true),
    totalCents: own ? netSpendCents(held) : summary ? summary.netSpendCents : null,
    totalsStale: !own && (stale || (summary !== null && summaryStale)),
  }
}

/**
 * How many rows down a list a reader is followed with pages before the rows held give way to them. Past it the pages
 * that replace the list are shorter than what the reader had, and they are moved.
 */
const FOLLOWED_ROWS = 500

/**
 * Whether the pages read so far can take the place of a list of `held` rows without moving whoever is reading it.
 * `down` says the reader was down the page when the rows held could first give way: at the top nothing above them can
 * change, and one page is as good as all of them.
 */
function pagesReach(
  { rows, complete, error }: PagerState,
  held: number,
  down: boolean,
): boolean {
  if (complete || error !== null) return true
  if (rows.length === 0) return false
  return !down || rows.length >= Math.min(held, FOLLOWED_ROWS)
}

/**
 * The list of the rows held and not of pages: while nothing can be read (`onCopy`), and after that until the pages
 * reach as far down as the rows held do (`pagesReach`), which this reads them for. A list that went from the rows held
 * to no rows while its first page was on its way, or to a first page shorter than the list a reader was down, would
 * take the screen from under them and leave them somewhere else.
 *
 * Where the reader is is noted as `onCopy` ends, before the screen is drawn again. Read later, when a page of rows
 * has come, the scroll position is no guide: WebKit gave 0 there for a reader two hundred rows down.
 */
function useHeldList(
  pager: TransactionPager,
  state: PagerState,
  list: () => ListView,
): ListView | null {
  const { onCopy } = useConnectivityState()
  const [kept, setKept] = useState<'no' | 'top' | 'down'>(onCopy ? 'top' : 'no')
  const [was, setWas] = useState(onCopy)
  const holding = onCopy || kept !== 'no'
  const held = useMemo(() => (holding ? list() : null), [holding, list])
  const reached = pagesReach(state, held?.results.length ?? 0, kept === 'down')
  if (was !== onCopy) {
    setWas(onCopy)
    setKept(onCopy || window.scrollY <= 0 ? 'top' : 'down')
  } else if (!onCopy && kept !== 'no' && reached) setKept('no')
  const { rows, loading } = state
  useEffect(() => {
    if (!onCopy && kept !== 'no' && !reached && rows.length > 0 && !loading) pager.loadMore()
  }, [pager, onCopy, kept, reached, rows.length, loading])
  return held
}

function usePagedRows(
  pager: TransactionPager,
  model: ExpenseModel,
  filter: TxnFilter,
): ListView {
  const { onCopy } = useConnectivityState()
  const { dataset } = model
  const sums = sumsOf(model)
  // A write made while this tab is not showing costs no read: the first screen to attach reads the list again.
  useEffect(() => pager.attach(), [pager])
  useEffect(() => {
    if (!onCopy) pager.setFilter(filter)
  }, [pager, filter, onCopy])
  const state = useSyncExternalStore(pager.subscribe, pager.getState)
  const { rows, complete, error, stale, loading } = state
  const payments = useMemo(() => {
    const cashRows = computeCashReconciliation(
      sums.transactions,
      dataset.accounts,
      dataset.settings,
      dataset.cashActuals,
    )
    return filteredStatementPayments(dataset.accountStatements, cashRows, dataset.accounts, dataset.settings, filter)
  }, [dataset.accountStatements, dataset.accounts, dataset.settings, dataset.cashActuals, sums, filter])
  const listRows = useMemo(() => pagedListRows(rows, payments, complete), [rows, payments, complete])
  const footer = useMemo(() => <PagedListFooter pager={pager} />, [pager])
  // Read from the pager whenever it changes: the figures it was taken from are the ones in `state`.
  const matching = useMemo(() => pager.matching(), [pager, state]) // eslint-disable-line react-hooks/exhaustive-deps -- `state` is what changes it
  // Offline there are no pages to read, but the rows held are still there to filter.
  const heldList = useCallback(() => {
    // Never stale, and said so as the pages say it: that is what frames the list (`StaleList`), and a frame that came with
    // the pages would have every row built anew under someone reading it.
    const list = { ...listOfHeldRows(model, sums, filter), stale: false }
    const notes = model.savedMonths && offlineWindowNotes(model.savedMonths, model.months, filter, list.listRows.length)
    return notes ? { ...list, ...notes } : list
  }, [model, sums, filter])
  const held = useHeldList(pager, state, heldList)
  if (held) return held
  // A first page that failed has no rows to show, and saying so is not the same as saying nothing matches.
  const failed =
    error !== null && rows.length === 0 && !loading ? <ListFailed onRetry={() => pager.loadMore()} /> : undefined
  return {
    results: rows as ListView['results'],
    listRows,
    ...figuresOf(state, payments.length),
    // Nothing is known until the first page has come, or has failed.
    loading: rows.length === 0 && !complete && error === null,
    stale,
    partial: !complete,
    failed,
    footer,
    matching,
  }
}

/** The pager as the Transactions tab takes it: its filter set from the screen's, its rows and count read back. */
export function pagedListOf(pager: TransactionPager): PagedList {
  return {
    pager,
    useList: (
      model,
      filter,
    ) => usePagedRows(pager, model, filter),
    useSelection: usePagedSelection,
  }
}
