/**
 * A person who saves bank pushes from the review list and then corrects the rows they made, every step through the
 * real Worker, middleware and routes over the database the caller supplies (SQLite with the real migrations). It takes
 * the database, as `expenseWorld` does, so that this file needs no Node types. Invented shops, names and amounts only.
 */
import { vi } from 'vitest'
import { OWNER, createExpenseWorld, type Handler, type World } from './expenseWorld'
import { capturePhone, type CapturePhone } from './capturePhone'
import { onRequestPost as postAccount } from '#functions/api/expenses/accounts/index.ts'
import { onRequestPost as postCategory } from '#functions/api/expenses/categories/index.ts'
import { onRequestPost as postTransaction } from '#functions/api/expenses/transactions/index.ts'
import { onRequestDelete as deleteOne, onRequestPatch as patchOne } from '#functions/api/expenses/transactions/[id].ts'
import {
  onRequestDelete as deleteBulk,
  onRequestPatch as patchBulk,
} from '#functions/api/expenses/transactions/bulk.ts'
import { onRequestGet as getSummary } from '#functions/api/expenses/transactions/summary.ts'
import { onRequestPost as submit } from '#functions/api/recommendations/[id]/submit.ts'
import { onRequestPost as dismiss } from '#functions/api/recommendations/[id]/dismiss.ts'
import { onRequestPost as link } from '#functions/api/recommendations/[id]/link.ts'
import { onRequestGet as list } from '#functions/api/recommendations/index.ts'

/** The part of node:sqlite's DatabaseSync the kit and its tests use. */
export interface SqliteDb {
  prepare(sql: string): {
    run(...args: Array<string | number | null>): unknown
    get(...args: Array<string | number | null>): unknown
    all(...args: Array<string | number | null>): unknown[]
  }
  exec(sql: string): void
}

/** A card push of an invented bank's wording, the merchant between the amount and the card. */
const PUSH = (
  merchant: string,
  cents: number,
) => `Has pagado ${(cents / 100).toFixed(2).replace('.', ',')} EUR en ${merchant} con tu tarjeta *4321`

export interface MerchantRowRead {
  key: string
  amount_cents: number
  description: string
  category_id: number | null
  votes: number
  last_seen: string
}

export type Suggested = { description: string | null; settled: boolean; categoryId: number | null }

export interface RowFields {
  description: string
  amountCents: number
  categoryId?: number | null
  accountId?: number
}

type Patch = Record<string, unknown>

async function seedReference(world: World) {
  const post = async (
    handler: Handler,
    path: string,
    body: unknown,
  ) => (await (await world.call(handler, { method: 'POST', path, body })).json<{ id: number }>()).id
  const account = (name: string) =>
    post(postAccount, '/accounts', { name, kind: 'debit', settlement: 'immediate', active: true })
  const category = (
    name: string,
    sortOrder: number,
  ) => post(postCategory, '/categories', { name, monthlyBudgetCents: 0, sortOrder, active: true })
  return {
    post,
    accountIds: [await account('Debit'), await account('Savings')],
    categoryIds: [await category('Food', 0), await category('Gifts', 1), await category('Transport', 2)],
  }
}

/** Decides a waiting payment through its route, at `at` when given. */
function decider(world: World) {
  return async (
    action: 'submit' | 'link' | 'dismiss',
    id: string,
    body: unknown,
    at?: string,
  ) => {
    if (at !== undefined) vi.setSystemTime(new Date(at))
    const handler = { submit, link, dismiss }[action]
    const path = `/../recommendations/${id}/${action}`
    const response = await world.call(handler, { method: 'POST', path, params: { id }, body })
    if (response.status !== 200 && response.status !== 201) throw new Error(`${action} answered ${response.status}`)
    return response
  }
}

/** The routes that correct rows, single and bulk. */
function corrections(world: World) {
  const summary = async (query: string) =>
    (await world.call(getSummary, { path: `/transactions/summary?${query}` })).json<{
      revision: string
      count: number
    }>()
  const one = (id: number) => ({ path: `/transactions/${id}`, params: { id: String(id) } })
  return {
    edit: (
      id: number,
      body: Patch,
    ) => world.call(patchOne, { method: 'PATCH', ...one(id), body }),
    remove: (id: number) => world.call(deleteOne, { method: 'DELETE', ...one(id) }),
    bulkEdit: (
      ids: number[],
      patch: Patch,
    ) => world.call(patchBulk, { method: 'PATCH', path: '/transactions/bulk', body: { ids, patch } }),
    bulkEditFilter: async (
      query: string,
      patch: Patch,
    ) => {
      const looked = await summary(`query=${encodeURIComponent(query)}`)
      const body = { filter: { query }, expectedCount: looked.count, expectedRevision: looked.revision, patch }
      return world.call(patchBulk, { method: 'PATCH', path: '/transactions/bulk', body })
    },
    bulkRemove: (ids: number[]) =>
      world.call(deleteBulk, { method: 'DELETE', path: '/transactions/bulk', body: { ids } }),
  }
}

/** Saves, links and reads back, for the owner whose payments the phone sends. */
function capture(
  world: World,
  sqlite: SqliteDb,
  phone: CapturePhone,
  row: (fields: RowFields) => Record<string, unknown>,
) {
  const decide = decider(world)
  const pushed = async (
    merchant: string,
    cents: number,
  ) => {
    const id = await phone.push(PUSH(merchant, cents))
    if (id === null) throw new Error('the push made no payment')
    return id
  }
  const sql = (
    query: string,
    ...args: Array<string | number | null>
  ) => sqlite.prepare(query).all(...args)
  /** Saves the waiting payment `id` as a row, decided at `at`, and answers the row's id. */
  const submitPayment = async (
    id: string,
    fields: RowFields,
    at: string,
  ) => (await (await decide('submit', id, { ...row(fields), allowDuplicate: true }, at)).json<{ id: number }>()).id
  return {
    pushed,
    decide,
    submitPayment,
    save: async (
      merchant: string,
      fields: RowFields,
      at: string,
    ) => submitPayment(await pushed(merchant, Math.abs(fields.amountCents)), fields, at),
    /** Points a push at a row typed by hand, decided at `at`. */
    link: async (
      merchant: string,
      txnId: number,
      at: string,
    ) => {
      const [held] = sql('SELECT amount_cents FROM transactions WHERE id = ?', txnId) as Array<{ amount_cents: number }>
      await decide('link', await pushed(merchant, Math.abs(held!.amount_cents)), { transactionId: txnId }, at)
    },
    /** Every merchant row of the owner, in key order. */
    memory: () =>
      sql(
        `SELECT key, amount_cents, description, category_id, votes, last_seen FROM capture_merchants WHERE owner = ?
         ORDER BY key, amount_cents, description`,
        OWNER,
      ) as MerchantRowRead[],
    /** What the list suggests for a fresh push at `merchant` for `cents`; the push is dismissed afterwards. */
    suggestionFor: async (
      merchant: string,
      cents: number,
    ): Promise<Suggested | null> => {
      const id = await pushed(merchant, cents)
      const response = await world.call(list, { method: 'GET', path: '/../recommendations' })
      const body = await response.json<{ recommendations: Array<{ id: string; suggestion: Suggested | null }> }>()
      await decide('dismiss', id, {})
      return body.recommendations.find((r) => r.id === id)?.suggestion ?? null
    },
  }
}

export async function correctionWorld(
  sqlite: SqliteDb,
  d1: D1Database,
) {
  const world = createExpenseWorld(sqlite, d1)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  const { post, accountIds, categoryIds } = await seedReference(world)
  const phone = await capturePhone(world.env.DB, OWNER, new Date('2026-11-03T08:45:00.000Z'))
  const row = (fields: RowFields) => ({
    date: '2026-11-03',
    budgetMonth: '2026-11',
    type: 'expense',
    accountId: accountIds[0],
    categoryId: categoryIds[0],
    cancelled: false,
    ...fields,
  })
  const captured = capture(world, sqlite, phone, row)
  // A second push of the wording at another merchant shows where the merchant sits, so later ones teach a name.
  for (const merchant of ['Alpha Shop', 'Beta Store']) {
    await captured.decide('dismiss', await captured.pushed(merchant, 100), {})
  }
  return {
    world,
    sqlite,
    accountIds,
    categoryIds,
    phone,
    ...corrections(world),
    ...captured,
    typed: (fields: RowFields) => post(postTransaction, '/transactions', row(fields)),
  }
}

export type CorrectionWorld = Awaited<ReturnType<typeof correctionWorld>>
