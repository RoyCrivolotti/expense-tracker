/**
 * Live D1-backed API client for /api/expenses (Cloudflare Access in production).
 * Local `vite dev` uses the read-only CSV source instead. The routes live in the area modules, assembled here.
 */
import type { LedgerSource } from './dataSource'
import { apiLedgerParts } from './apiLedgerParts'
import { attachmentRoutes, transactionRoutes } from './apiLedgerRoutes'
import { planningRoutes, wealthRoutes } from './apiPlanningRoutes'
import { flagsAndLabelsRoutes, referenceRoutes } from './apiReferenceRoutes'

export const apiDataSource: LedgerSource = {
  canWrite: true,
  ...apiLedgerParts,
  ...transactionRoutes,
  ...attachmentRoutes,
  ...flagsAndLabelsRoutes,
  ...referenceRoutes,
  ...planningRoutes,
  ...wealthRoutes,
}
