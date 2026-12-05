/**
 * Live D1-backed API client for /api/expenses (Cloudflare Access in production).
 * Local `vite dev` uses the read-only CSV source instead. The routes live in the area modules, assembled here.
 */
import type { ExpenseDataset } from '../types'
import type { LedgerSource } from './dataSource'
import { req } from './apiClient'
import { apiLedgerParts } from './apiLedgerParts'
import { attachmentRoutes, transactionRoutes } from './apiLedgerRoutes'
import { planningRoutes, wealthRoutes } from './apiPlanningRoutes'
import { flagsAndLabelsRoutes, referenceRoutes } from './apiReferenceRoutes'
import { BASE } from './apiRoutes'

export const apiDataSource: LedgerSource = {
  canWrite: true,
  load: () => req<ExpenseDataset>(BASE),
  ...apiLedgerParts,
  ...transactionRoutes,
  ...attachmentRoutes,
  ...flagsAndLabelsRoutes,
  ...referenceRoutes,
  ...planningRoutes,
  ...wealthRoutes,
}
