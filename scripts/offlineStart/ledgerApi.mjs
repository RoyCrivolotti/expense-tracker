/**
 * The routes the app reads a ledger in parts from, answered from a dataset by the repo's own in-memory source, which
 * serves the shapes the real routes do (`src/data/inMemoryLedgerParts.ts`). Two people's ledgers never share a `revision`
 * on the real server, and a page that finds the one it holds unchanged reads no rows.
 */
import { tsImport } from 'tsx/esm/api'

const { inMemoryLedgerParts } = await tsImport('#src/data/inMemoryLedgerParts.ts', import.meta.url)
const { parseTransactionQuery } = await tsImport('#functions/_shared/transactionQueryParams.ts', import.meta.url)

export function serveLedgerParts(
  site,
  dataset,
  revision = 'r1',
) {
  const parts = inMemoryLedgerParts(() => ({ dataset, revision }))
  const range = (url) => ({ from: url.searchParams.get('from'), to: url.searchParams.get('to') })
  const routes = {
    '/api/expenses/reference': () => parts.readReferencePart(),
    '/api/expenses/transactions/months': (url) => parts.readMonthsPart(range(url)),
    '/api/expenses/cube': (url) => parts.readCubePart(range(url)),
    '/api/expenses/series': () => parts.readSeriesPart(),
    '/api/expenses/usage': () => parts.readUsagePart(),
    '/api/expenses/attachments': () => parts.readReceiptsPart(),
    // What the Transactions tab reads its list from, with the query read as the real routes read it.
    '/api/expenses/transactions/list': (url) => {
      const { filter, limit, cursor } = parseTransactionQuery(url)
      return parts.readTransactionPage(filter, { limit, cursor })
    },
    '/api/expenses/transactions/summary': (url) => parts.readTransactionSummary(parseTransactionQuery(url).filter),
    '/api/expenses/transactions/recent': (url) =>
      parts.readRecentTransactions({ limit: Number(url.searchParams.get('limit') ?? 8) }),
  }
  for (const [path, answer] of Object.entries(routes)) site.state.api.set(path, answer)
}
