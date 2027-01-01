/**
 * The plans both requests that make one with its payment are tried over, for a payment that is saved already and for a
 * new one: how many, for what, when and on which account, and what the ledger shows after the next read.
 */
import type { Transaction } from '#src/domain/types.ts'
import { inMonth, type Asked, type Shown } from './planWorld'

export interface PlanCase {
  account: 'card' | 'debit'
  over: Partial<Transaction>
  asked: Required<Omit<Asked, 'seen'>>
  ledger: Shown[]
  active: boolean
}

export const PLAN_CASES: [string, PlanCase][] = [
  [
    'the only payment, this month, on a card',
    {
      account: 'card',
      over: {},
      asked: { count: 1, at: 1, now: 10_000, each: 10_000 },
      ledger: [['2026-05', 10_000, 1]],
      active: false,
    },
  ],
  [
    'the only payment, a later month, on a debit account',
    {
      account: 'debit',
      over: inMonth('2026-09'),
      asked: { count: 1, at: 1, now: 10_000, each: 10_000 },
      ledger: [['2026-09', 10_000, 1]],
      active: false,
    },
  ],
  [
    'two that divide evenly, this month, on a card',
    {
      account: 'card',
      over: {},
      asked: { count: 2, at: 1, now: 5_000, each: 5_000 },
      ledger: [['2026-05', 5_000, 1]],
      active: true,
    },
  ],
  [
    'two with a cent over, both due, on a card',
    {
      account: 'card',
      over: { ...inMonth('2026-04'), amountCents: 9_999 },
      asked: { count: 2, at: 1, now: 5_000, each: 4_999 },
      ledger: [
        ['2026-04', 5_000, 1],
        ['2026-05', 4_999, 2],
      ],
      active: false,
    },
  ],
  [
    'two with a cent over, the first past, on a debit account',
    {
      account: 'debit',
      over: { ...inMonth('2026-04'), amountCents: 9_999 },
      asked: { count: 2, at: 1, now: 5_000, each: 4_999 },
      ledger: [['2026-04', 5_000, 1]],
      active: true,
    },
  ],
  [
    'three, this month, on a card',
    {
      account: 'card',
      over: {},
      asked: { count: 3, at: 1, now: 3_334, each: 3_333 },
      ledger: [['2026-05', 3_334, 1]],
      active: true,
    },
  ],
  [
    'three, a later month, on a card',
    {
      account: 'card',
      over: inMonth('2026-08'),
      asked: { count: 3, at: 1, now: 3_334, each: 3_333 },
      ledger: [['2026-08', 3_334, 1]],
      active: true,
    },
  ],
  [
    'three of a refund from a past month, on a card',
    {
      account: 'card',
      over: { ...inMonth('2026-04'), type: 'refund' },
      asked: { count: 3, at: 1, now: 3_334, each: 3_333 },
      ledger: [
        ['2026-04', 3_334, 1],
        ['2026-05', 3_333, 2],
      ],
      active: true,
    },
  ],
  [
    'three of a refund from a past month, on a debit account',
    {
      account: 'debit',
      over: { ...inMonth('2026-04'), type: 'refund' },
      asked: { count: 3, at: 1, now: 3_334, each: 3_333 },
      ledger: [['2026-04', 3_334, 1]],
      active: true,
    },
  ],
  [
    'three of an income, each the whole amount, on a debit account',
    {
      account: 'debit',
      over: { type: 'income', amountCents: 2_500 },
      asked: { count: 3, at: 2, now: 2_500, each: 2_500 },
      ledger: [['2026-05', 2_500, 2]],
      active: true,
    },
  ],
  [
    'three of money taken out of an investment, on a debit account',
    {
      account: 'debit',
      over: { type: 'investment', amountCents: -10_000 },
      asked: { count: 3, at: 1, now: -3_334, each: 3_333 },
      ledger: [['2026-05', -3_334, 1]],
      active: true,
    },
  ],
  [
    'the fourth of six from a past month, on a card',
    {
      account: 'card',
      over: { ...inMonth('2026-04'), amountCents: 5_000 },
      asked: { count: 6, at: 4, now: 835, each: 833 },
      ledger: [
        ['2026-04', 835, 4],
        ['2026-05', 833, 5],
      ],
      active: true,
    },
  ],
  [
    'twelve split from a past month, on a card',
    {
      account: 'card',
      over: inMonth('2026-03'),
      asked: { count: 12, at: 1, now: 837, each: 833 },
      ledger: [
        ['2026-03', 837, 1],
        ['2026-04', 833, 2],
        ['2026-05', 833, 3],
      ],
      active: true,
    },
  ],
  [
    'twelve of the whole amount each, from a past month, on a card',
    {
      account: 'card',
      over: { ...inMonth('2026-04'), amountCents: 2_500 },
      asked: { count: 12, at: 1, now: 2_500, each: 2_500 },
      ledger: [
        ['2026-04', 2_500, 1],
        ['2026-05', 2_500, 2],
      ],
      active: true,
    },
  ],
  [
    'twelve of the whole amount each, a later month, on a debit account',
    {
      account: 'debit',
      over: { ...inMonth('2026-07'), amountCents: 2_500 },
      asked: { count: 12, at: 1, now: 2_500, each: 2_500 },
      ledger: [['2026-07', 2_500, 1]],
      active: true,
    },
  ],
  [
    'the last of twelve, from a past month, on a card',
    {
      account: 'card',
      over: inMonth('2026-02'),
      asked: { count: 12, at: 12, now: 837, each: 833 },
      ledger: [['2026-02', 837, 12]],
      active: false,
    },
  ],
  [
    'the last but one of the most there can be, on a card',
    {
      account: 'card',
      over: inMonth('2026-04'),
      asked: { count: 120, at: 119, now: 163, each: 83 },
      ledger: [
        ['2026-04', 163, 119],
        ['2026-05', 83, 120],
      ],
      active: false,
    },
  ],
]
