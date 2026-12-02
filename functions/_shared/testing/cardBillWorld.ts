/**
 * A world for the card-bill tests: a current account, deferred cards with purchases logged on them, and pushes sent
 * through the real capture Worker into the database the routes read. Names, wordings and amounts are invented.
 */
import { expect, vi } from 'vitest'
import { createD1AccessRepository } from '../adapters/d1AccessRepository'
import { createD1CaptureRepository } from '../adapters/d1CaptureRepository'
import { createCaptureKey } from '#src/domain/application/captureKeyService.ts'
import type { Recommendation } from '#src/domain/ports/captureRecommendations.ts'
import { handleCapture } from '#workers/capture/src/handle.ts'
import { onRequestPost as postAccount } from '#functions/api/expenses/accounts/index.ts'
import { onRequestPost as postCategory } from '#functions/api/expenses/categories/index.ts'
import { onRequestPost as postTransaction } from '#functions/api/expenses/transactions/index.ts'
import { onRequestPut as putStatement } from '#functions/api/expenses/statements/index.ts'
import { onRequestGet as list } from '#functions/api/recommendations/index.ts'
import { OWNER, createExpenseWorld, type World } from './expenseWorld'
import type { Sqlite } from './rollupOracle'

export interface CardBillWorld {
  world: World
  sqlite: Sqlite
  /** Sends one push written at `at`, received a minute later. The id of its payment, or null when none was stored. */
  push: (
    title: string,
    body: string,
    at: string,
  ) => Promise<string | null>
  account: (
    name: string,
    settlement: 'immediate' | 'deferred',
  ) => Promise<number>
  /** Logs a purchase (or a refund) on an account in a budget month. */
  spend: (
    accountId: number,
    budgetMonth: string,
    amountCents: number,
    type?: 'expense' | 'refund',
  ) => Promise<void>
  markPaid: (
    accountId: number,
    yearMonth: string,
    paidOn: string,
  ) => Promise<void>
  rolloverDay: (day: number) => void
  listed: () => Promise<Recommendation[]>
}

const count = (sqlite: Sqlite) => (sqlite.prepare('SELECT COUNT(*) AS n FROM capture_events').get() as { n: number }).n

function pusher(
  world: World,
  sqlite: Sqlite,
  bearer: string,
): CardBillWorld['push'] {
  return async (
    title,
    body,
    at,
  ) => {
    const env = { DB: world.env.DB, OWNER_EMAIL: OWNER, CAPTURE_REPLAY_SECRET: 'replay-secret' }
    const before = count(sqlite)
    const response = await handleCapture(
      new Request('https://capture.example.test/capture', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${bearer}` },
        body: JSON.stringify({ source: 'mybank', title, body, date: at }),
      }),
      env,
      {
        captures: createD1CaptureRepository(env),
        access: createD1AccessRepository(env),
        now: () => new Date(Date.parse(at) + 60_000),
        log: () => undefined,
      },
    )
    expect(response.status).toBe(200)
    if (count(sqlite) === before) return null
    return (sqlite.prepare('SELECT rec_id FROM capture_events ORDER BY rowid DESC LIMIT 1').get() as { rec_id: string })
      .rec_id
  }
}

async function created(response: Response): Promise<number> {
  expect(response.status).toBe(201)
  return (await response.json<{ id: number }>()).id
}

function ledger(
  world: World,
  categoryId: number,
): Pick<CardBillWorld, 'account' | 'spend' | 'markPaid'> {
  return {
    account: async (
      name,
      settlement,
    ) => {
      const body = { name, kind: settlement === 'deferred' ? 'credit' : 'debit', settlement, active: true }
      return created(await world.call(postAccount, { method: 'POST', path: '/accounts', body }))
    },
    spend: async (
      accountId,
      budgetMonth,
      amountCents,
      type = 'expense',
    ) => {
      const body = {
        date: `${budgetMonth}-10`,
        budgetMonth,
        description: 'Purchase',
        accountId,
        categoryId,
        type,
        amountCents,
        cancelled: false,
      }
      await created(await world.call(postTransaction, { method: 'POST', path: '/transactions', body }))
    },
    markPaid: async (
      accountId,
      yearMonth,
      paidOn,
    ) => {
      const body = { accountId, yearMonth, paid: true, paidOn }
      expect((await world.call(putStatement, { method: 'PUT', path: '/statements', body })).status).toBe(200)
    },
  }
}

export async function cardBillWorld(
  sqlite: Sqlite,
  d1: D1Database,
): Promise<CardBillWorld> {
  const world = createExpenseWorld(sqlite, d1)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  const key = await createCaptureKey(
    createD1CaptureRepository(world.env),
    OWNER,
    'Phone',
    new Date('2027-01-01T00:00:00Z'),
  )
  const categoryId = await created(
    await world.call(postCategory, {
      method: 'POST',
      path: '/categories',
      body: { name: 'Shopping', monthlyBudgetCents: 0, sortOrder: 1, active: true },
    }),
  )
  return {
    world,
    sqlite,
    push: pusher(world, sqlite, key!.key),
    ...ledger(world, categoryId),
    rolloverDay: (day) => {
      sqlite
        .prepare(
          `INSERT INTO settings (owner, budget_rollover_day) VALUES (?, ?)
           ON CONFLICT(owner) DO UPDATE SET budget_rollover_day = excluded.budget_rollover_day`,
        )
        .run(OWNER, day)
    },
    listed: async () => {
      const response = await world.call(list, { path: '/../recommendations' })
      expect(response.status).toBe(200)
      return (await response.json<{ recommendations: Recommendation[] }>()).recommendations
    },
  }
}

/** A balance notice with a minus and no merchant: what a bank sends when a card's bill leaves the account. */
export const balanceNotice = (
  written: string,
  at: string,
) => ['Movimiento', `Movimiento de -${written} EUR en la cuenta **0042`, at] as const

/**
 * Money received with no sign, then a balance push a second later that writes a plus: one payment, which the joined
 * push says is money in though its own push says nothing of direction. The ids are equal; the second is returned.
 */
export async function moneyInByJoinedPush(
  w: Pick<CardBillWorld, 'push'>,
  written: string,
): Promise<{ first: string; joined: string }> {
  const first = (await w.push('Money in', `A friend sent you ${written} EUR`, '2027-03-06T10:00:00+01:00'))!
  const joined = (await w.push(
    'Account update',
    `Movement of +${written} EUR on account **0077`,
    '2027-03-06T10:00:01+01:00',
  ))!
  return { first, joined }
}

/** A bill the bank announces for `day`, naming `merchant`, two days before. */
export const announcement = (
  merchant: string,
  written: string,
  day: string,
) =>
  [
    'Aviso de recibo',
    `El ${day} se cobrará el recibo de ${written} EUR de ${merchant} en la cuenta **0042`,
    `${day.slice(0, 8)}${String(Number(day.slice(8)) - 2).padStart(2, '0')}T09:15:00+01:00`,
  ] as const
