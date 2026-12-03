import { describe, expect, it } from 'vitest'
import type { TemplateFacts } from '../capture/learn'
import { WHAT_BUTTONS_TEACH, WHAT_DONT_ADD_TEACHES, type Button, type Taught } from '../capture/sameMoney.cases'
import { readPushSlots } from '../capture/slots'
import type { NewTransaction } from '../data/dataSource'
import type { CardBillMark } from '../ports/captureCardBills'
import type { DecisionLearning } from '../ports/captureLearning'
import type { Recommendation } from '../ports/captureRecommendations'
import type { CaptureRepository } from '../ports/captureRepository'
import type { ExpenseRepository } from '../ports/expenseRepository'
import { markCardBill, markNotCardBill } from './cardBillDecisions'
import { dismissDuplicate } from './duplicateDismissal'
import { dismissRecommendation, linkRecommendation, submitRecommendation } from './recommendationService'

/* Presses the buttons of `sameMoney.cases.ts` on a repository in memory, and reads back everything they taught. */

const OWNER = 'casey@example.com'
const NOW = new Date('2026-06-12T10:00:00Z')
const NOTICE = '00000000-0000-4000-8000-000000000001'
const CHARGE = '00000000-0000-4000-8000-000000000002'
const CARD = 7

const UNTAUGHT: TemplateFacts = {
  accepts: 0,
  amountSlot: null,
  amountMark: null,
  type: null,
  accountId: null,
  ignoredAt: null,
}

const ENTRY: NewTransaction = {
  date: '2026-06-12',
  budgetMonth: '2026-06',
  description: 'Coffee',
  accountId: 1,
  categoryId: 1,
  type: 'expense',
  amountCents: 1250,
  cancelled: false,
}

const waiting = (
  id: string,
  localDate: string,
  arrived: string,
): Recommendation => ({
  id,
  owner: OWNER,
  accountId: null,
  amountCents: 1250,
  currency: 'EUR',
  occurredAt: `${arrived}T14:00:00+02:00`,
  localDate,
  merchantRaw: 'Example Cafe',
  descriptionSuggested: null,
  suggestedType: 'expense',
  createdAt: `${arrived}T12:00:00.000Z`,
  state: 'open',
  txnId: null,
  decidedAt: null,
})

/** A bill notice and its charge, both of them waiting, whose wording and merchant remember what each press taught. */
function world() {
  let facts = UNTAUGHT
  const merchants = new Set<string>()
  const cards = new Set<string>()
  const payments = [waiting(NOTICE, '2026-06-12', '2026-06-10'), waiting(CHARGE, '2026-06-12', '2026-06-12')]
  const transaction = { id: 1, ...ENTRY }
  const fake = {
    getRecommendation: (
      _owner: string,
      id: string,
    ) => Promise.resolve(payments.find((p) => p.id === id) ?? null),
    findPossibleMatch: () => Promise.resolve(null),
    recommendationAnswering: () => Promise.resolve(null),
    decideRecommendation: () => Promise.resolve(true),
    merchantRows: () => Promise.resolve([]),
    eventOfRecommendation: () =>
      Promise.resolve({
        templateId: 'wording',
        slots: JSON.stringify(readPushSlots('Card payment', 'You paid 12,50 EUR at Example Cafe')),
        last4: null,
        facts,
        joined: [],
      }),
    applyDecisionLearning: (
      _owner: string,
      _id: string,
      learned: DecisionLearning,
    ) => {
      facts = learned.template?.facts ?? facts
      for (const vote of learned.merchants) merchants.add(`Example Cafe is ${vote.description}`)
      return Promise.resolve()
    },
    accountSettlement: () => Promise.resolve('deferred' as const),
    markCardBill: (
      _owner: string,
      mark: CardBillMark,
    ) => {
      for (const key of mark.keys) cards.add(`${key} pays card ${mark.accountId}`)
      return Promise.resolve(true)
    },
    markNotCardBill: (
      _owner: string,
      _id: string,
      key: string | null,
    ) => {
      if (key !== null) cards.add(`${key} pays no card`)
      return Promise.resolve(true)
    },
  }
  const captures = fake as unknown as CaptureRepository
  const expenses = {
    insertTransaction: () => Promise.resolve(transaction),
    getTransaction: () => Promise.resolve(transaction),
  } as unknown as ExpenseRepository

  const press: Record<Button, () => Promise<{ ok: boolean }>> = {
    Add: () => submitRecommendation(captures, expenses, OWNER, NOTICE, ENTRY, NOW),
    'Link instead': () => linkRecommendation(captures, expenses, OWNER, NOTICE, transaction.id, NOW),
    'Don’t add': () => dismissRecommendation(captures, OWNER, NOTICE, NOW),
    'Dismiss duplicate': () => dismissDuplicate(captures, OWNER, NOTICE, CHARGE, NOW),
    'Mark paid': () => markCardBill(captures, OWNER, NOTICE, { accountId: CARD, statement: null, with: [] }, NOW),
    'Not a card bill': () => markNotCardBill(captures, OWNER, NOTICE, NOW),
  }
  const list = (lines: Iterable<string>) => [...lines].join(', ') || 'nothing'
  const taught = (): Taught => ({
    wording: list(
      Object.entries(facts)
        .filter(([key, value]) => value !== UNTAUGHT[key as keyof TemplateFacts])
        .map(([key, value]) => (key === 'ignoredAt' ? 'muted' : `${key} ${value}`)),
    ),
    merchant: list(merchants),
    card: list(cards),
  })
  return { press, taught }
}

describe.each([
  ['what each button teaches today', WHAT_BUTTONS_TEACH],
  ['what "Don’t add" teaches today', WHAT_DONT_ADD_TEACHES],
])('%s', (_title, lessons) => {
  it.each(Object.entries(lessons))('%s', async (_name, { buttons, today }) => {
    const { press, taught } = world()
    for (const button of buttons) expect((await press[button]()).ok).toBe(true)
    expect(taught()).toEqual(today)
  })
})
