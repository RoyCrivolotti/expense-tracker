import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as decisions from '#src/data/recommendationDecisionsApi.ts'
import * as api from '#src/data/recommendationsApi.ts'
import { billRec, type BillWorld } from '#src/testing/cardBillKit.ts'
import { makeTransaction } from '#src/testing/factories.ts'
import { makeActions } from '#src/testing/makeActions.ts'
import { askedAgainst, askedTogether, makeRecommendation, makeReviewModel, pushAt } from '#src/testing/reviewKit.ts'
import { MoneyFormatProvider } from '../hooks/MoneyFormatProvider'
import { ToastProvider } from '../hooks/ToastProvider'
import { ReviewProvider } from './ReviewProvider'
import { useReviewCore } from './reviewContext'
import type { ReviewView } from './reviewFields'
import { useReviewApi } from './useReviewApi'
import { UNDO_MS } from './usePendingAction'

vi.mock('#src/data/recommendationsApi.ts', async (original) => ({
  ...(await original<typeof api>()),
  fetchRecommendations: vi.fn(),
}))
vi.mock('#src/data/recommendationDecisionsApi.ts', () => ({
  dismissRecommendation: vi.fn(),
  answerSame: vi.fn(),
  markCardBill: vi.fn(),
  muteWording: vi.fn(),
}))

/**
 * A notice that names its merchant and the charge it announced, a card's bill to mark in one tap, a second one for the
 * same statement (`extra`), two known payments and one whose notification's wording can be muted (`gym`). `lunch` and
 * `snack` are worded as `gym` is, and `lunch` costs what `coffee` does, and `twin`
 * what the charge does.
 */
const ID = { notice: 1, charge: 2, bill: 3, coffee: 4, tea: 5, extra: 6, gym: 7, lunch: 8, snack: 9, twin: 0 }
type Name = keyof typeof ID
const id = (name: Name) => `0b0c0d0e-1111-4222-8333-44445555666${ID[name]}`
const REMEMBERED: BillWorld = { answers: [['PAGO RECIBO EJEMPLO', { answer: 'yes', accountId: 2 }]] }
const CARD_USED = { templateId: 't1', skeleton: 'card used <N> <C> at <M>', accepts: 0 }
const pair = { amountCents: 4730, localDate: '2026-11-23' }
const list = () => [
  ...askedTogether(
    makeRecommendation({
      id: id('charge'),
      ...pair,
      merchantRaw: 'CAFE EXAMPLE 0042',
      occurredAt: pushAt(2026, 11, 23, 8, 10),
    }),
    makeRecommendation({
      id: id('notice'),
      ...pair,
      merchantRaw: 'INVENTED WATER CO',
      wording: { templateId: 't2', skeleton: 'bill of <N> <C> from <M>', accepts: 0 },
      occurredAt: pushAt(2026, 11, 19, 10, 2),
    }),
  ),
  makeRecommendation({ id: id('twin'), amountCents: 4730 }),
  makeRecommendation({ id: id('coffee') }),
  makeRecommendation({ id: id('tea'), amountCents: 210 }),
  makeRecommendation({ id: id('gym'), amountCents: 3990, wording: CARD_USED }),
  makeRecommendation({
    id: id('lunch'),
    localDate: '2026-11-02',
    occurredAt: pushAt(2026, 11, 2, 13, 10),
    wording: CARD_USED,
  }),
  makeRecommendation({ id: id('snack'), amountCents: 175, wording: CARD_USED }),
  billRec({ id: id('bill'), localDate: '2026-11-04', occurredAt: pushAt(2026, 11, 4, 8, 10) }, REMEMBERED),
  billRec(
    { id: id('extra'), amountCents: 101000, localDate: '2026-11-05', occurredAt: pushAt(2026, 11, 5, 8, 10) },
    REMEMBERED,
  ),
]

function Rows() {
  const core = useReviewCore()!
  // "Never recommend…" is in the form, which is not drawn here: the press goes straight to the step the form is given.
  const r = useReviewApi({ ...core, openForm: (seed) => void seed.queue?.mute?.mute(false) })
  const answer = (same: boolean) => (v: ReviewView) => r.answer(r.asked(v)!, same)
  const presses = { ...r, same: answer(true), different: answer(false) }
  return r.views.map((v) => (
    <div key={v.rec.id} data-testid={v.rec.id}>
      {r.failures.get(v.rec.id)}
      {r.asked(v) && 'Same payment?'}
      {(['add', 'dontAdd', 'same', 'different', 'markPaid', 'review'] as const).map((how) => (
        <button key={how} onClick={() => presses[how](v)}>
          {how} {v.rec.id}
        </button>
      ))}
    </div>
  ))
}

const sent: string[] = []
/** The sends that fail. */
const refused = new Set<string>()
/** What the server no longer lists. */
const gone = new Set<string>()
/** What every send waits for before it is answered. */
let answers = Promise.resolve()
const statementMarked = vi.fn()

const answerWith = (all: api.RecommendationInfo[]) => {
  const recommendations = all.filter((r) => !gone.has(r.id))
  return { recommendations, next: null, openCount: recommendations.length }
}

beforeEach(async () => {
  vi.useFakeTimers()
  sent.length = 0
  refused.clear()
  gone.clear()
  answers = Promise.resolve()
  const name = (rec: string) => Object.keys(ID).find((k) => id(k as Name) === rec)
  const send =
    (how: string) =>
    async (rec: string): Promise<never> => {
      sent.push(`${how} ${name(rec)}`)
      await answers
      if (refused.has(`${how} ${name(rec)}`)) throw new Error('Request failed (500)')
      if (how !== 'different') gone.add(rec)
      return undefined as never
    }
  vi.mocked(decisions.dismissRecommendation).mockImplementation(send('dontAdd'))
  vi.mocked(decisions.answerSame).mockImplementation((rec, same) => send(same ? 'same' : 'different')(rec))
  vi.mocked(decisions.markCardBill).mockImplementation(send('markPaid'))
  vi.mocked(decisions.muteWording).mockImplementation((_template, rec) => send('review')(rec))
  const submitRecommendation = vi.fn(async (rec: string) => {
    await send('add')(rec)
    return makeTransaction({ id: 50 })
  })
  vi.mocked(api.fetchRecommendations).mockImplementation(() => Promise.resolve(answerWith(list())))
  render(
    <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
      <ToastProvider>
        <ReviewProvider model={makeReviewModel()} actions={makeActions({ submitRecommendation, statementMarked })}>
          <Rows />
        </ReviewProvider>
      </ToastProvider>
    </MoneyFormatProvider>,
  )
  await tick(0)
})
afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
})

const tick = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const decide = (what: string) => {
  const [how, name] = what.split(' ') as [string, Name]
  fireEvent.click(screen.getByRole('button', { name: `${how} ${id(name)}` }))
}
const waiting = () => (Object.keys(ID) as Name[]).filter((name) => screen.queryByTestId(id(name)))
const undos = () => screen.queryAllByRole('button', { name: /^Undo: / })

/**
 * One of each kind of decision, on payments that have nothing to do with each other. `review gym` is "Never recommend…".
 */
const KINDS = ['add coffee', 'dontAdd tea', 'same notice', 'markPaid bill', 'review gym']
const PAIRS = KINDS.flatMap((a) => KINDS.filter((b) => b !== a).map((b) => [a, b] as const))
const nameOf = (what: string) => what.split(' ')[1] as Name
/** Why a payment came back is on its row. An answer says it in its message alone. */
const expectSaid = (what: string) =>
  expect(screen.getByTestId(id(nameOf(what))).textContent).toMatch(
    what.startsWith('same') ? /^Same payment\?/ : /^Request failed \(500\)/,
  )

describe('two decisions held at once', () => {
  it.each(PAIRS)('%s, then %s: each is sent in turn, oldest first', async (a, b) => {
    decide(a)
    await tick(1_000)
    decide(b)
    expect(undos()).toHaveLength(2)
    expect(waiting()).not.toContain(nameOf(a))
    expect(waiting()).not.toContain(nameOf(b))

    await tick(UNDO_MS - 1_000)
    expect(sent).toEqual([a])
    expect(undos()).toHaveLength(1)
    await tick(1_000)
    expect(sent).toEqual([a, b])
    expect(undos()).toHaveLength(0)
    expect(statementMarked).toHaveBeenCalledTimes(sent.includes('markPaid bill') ? 1 : 0)
  })

  it.each(PAIRS)('%s, then %s: undoing the first sends the second alone', async (a, b) => {
    decide(a)
    decide(b)
    fireEvent.click(undos()[0]!)
    expect(waiting()).toContain(nameOf(a))
    expect(waiting()).not.toContain(nameOf(b))
    await tick(UNDO_MS * 2)
    expect(sent).toEqual([b])
  })

  it.each(PAIRS)('%s, then %s: undoing the second sends the first alone', async (a, b) => {
    decide(a)
    decide(b)
    fireEvent.click(undos()[1]!)
    expect(waiting()).toContain(nameOf(b))
    expect(waiting()).not.toContain(nameOf(a))
    await tick(UNDO_MS * 2)
    expect(sent).toEqual([a])
  })

  it.each(PAIRS)('%s, then %s: the first failing puts back its own payment alone', async (a, b) => {
    refused.add(a)
    decide(a)
    await tick(1_000)
    decide(b)
    await tick(UNDO_MS - 1_000)

    expectSaid(a)
    expect(screen.getByText(/^Couldn't .* It is back in the list\.$|^Answer not saved/)).toBeInTheDocument()
    expect(waiting()).not.toContain(nameOf(b))
    expect(undos()).toHaveLength(1)
    await tick(1_000)
    expect(sent).toEqual([a, b])
    expect(waiting()).not.toContain(nameOf(b))
  })

  it.each(PAIRS)('%s, then %s: the second failing leaves the first sent, and is not tried again', async (a, b) => {
    refused.add(b)
    decide(a)
    decide(b)
    await tick(UNDO_MS * 3)

    expect(sent).toEqual([a, b])
    expect(waiting()).toContain(nameOf(b))
    expectSaid(b)
  })

  it.each(KINDS.map((_, i) => [0, 1, 2].map((n) => KINDS[(i + n) % KINDS.length]!) as [string, string, string]))(
    '%s, %s, then %s: the third sends the first at once',
    async (a, b, c) => {
      for (const what of [a, b, c]) decide(what)
      await tick(0)
      expect(sent).toEqual([a])
      expect(undos()).toHaveLength(2)
      await tick(UNDO_MS)
      expect(sent).toEqual([a, b, c])
    },
  )

  it('names each Undo for its own decision, the older one first', () => {
    decide('dontAdd coffee')
    decide('dontAdd tea')
    decide('markPaid bill')

    expect(undos().map((button) => button.getAttribute('aria-label'))).toEqual([
      'Undo: Dismissed · Cafe Example',
      'Undo: Travel Credit October marked paid · 4 Nov',
    ])
  })

  it('answers the shortcut for the newest, then for the one before', async () => {
    decide('add coffee')
    decide('dontAdd tea')
    const shortcut = () => fireEvent.keyDown(document.body, { code: 'KeyZ', altKey: true })

    shortcut()
    expect(waiting()).toContain('tea')
    expect(waiting()).not.toContain('coffee')
    shortcut()
    expect(waiting()).toContain('coffee')
    await tick(UNDO_MS)
    expect(sent).toEqual([])
  })
})

describe('two decisions about the same thing', () => {
  it.each([
    ['same notice', 'add charge'],
    ['same notice', 'dontAdd charge'],
    ['dontAdd notice', 'add charge'],
    ['dontAdd charge', 'dontAdd notice'],
    ['markPaid bill', 'markPaid extra'],
    ['review notice', 'dontAdd charge'],
    ['dontAdd charge', 'review notice'],
  ])('%s, then %s: undoing the first undoes both', async (a, b) => {
    const before = waiting()
    decide(a)
    decide(b)
    expect(waiting()).toHaveLength(before.length - 2)

    fireEvent.click(undos()[0]!)
    expect(undos()).toHaveLength(0)
    expect(waiting()).toEqual(before)
    await tick(UNDO_MS * 2)
    expect(sent).toEqual([])
  })

  it('undoing the second leaves the first', async () => {
    decide('same notice')
    decide('dontAdd charge')
    fireEvent.click(undos()[1]!)
    await tick(UNDO_MS)

    expect(sent).toEqual(['same notice'])
    expect(waiting()).toContain('charge')
  })

  it('still sends the second when the first fails, whose own payment comes back', async () => {
    refused.add('same notice')
    decide('same notice')
    decide('add charge')
    await tick(UNDO_MS)

    expect(sent).toEqual(['same notice', 'add charge'])
    expect(waiting()).toContain('notice')
    expect(waiting()).not.toContain('charge')
    expect(screen.getByText(/^Answer not saved/)).toBeInTheDocument()
  })
})

describe('"No, different" as one of two decisions held', () => {
  const asks = () => screen.getByTestId(id('notice')).textContent?.startsWith('Same payment?')

  it.each([
    ['different notice', 'dontAdd tea', 0],
    ['dontAdd tea', 'different notice', 1],
  ])('%s, then %s: undoing the answer asks again and leaves the other', async (a, b, answer) => {
    decide(a)
    decide(b)
    expect(asks()).toBe(false)
    fireEvent.click(undos()[answer]!)
    expect(asks()).toBe(true)
    await tick(UNDO_MS)
    expect(sent).toEqual(['dontAdd tea'])
  })

  it('undoing it also undoes a later decision on either payment', async () => {
    const before = waiting()
    decide('different notice')
    decide('dontAdd charge')
    fireEvent.click(undos()[0]!)
    expect(waiting()).toEqual(before)
    expect(asks()).toBe(true)
    await tick(UNDO_MS)
    expect(sent).toEqual([])
  })

  it('is undone with an earlier decision on the payment it was paired with', async () => {
    decide('dontAdd charge')
    // Decided on another device meanwhile, so the notice is asked about an entry instead.
    const entry = { transactionId: 41, description: 'Water', date: '2026-11-20', amountCents: 4730, type: 'expense' }
    const now = list().map((r) => (r.id === id('notice') ? { ...r, samePayment: askedAgainst(entry) } : r))
    vi.mocked(api.fetchRecommendations).mockResolvedValue(answerWith(now))
    act(() => api.announceRecommendationsChanged())
    await tick(0)
    decide('different notice')

    fireEvent.click(undos()[0]!)
    expect(undos()).toHaveLength(0)
    await tick(UNDO_MS)
    expect(sent).toEqual([])
  })
})

describe('two decisions held as the page closes', () => {
  /** Closes the page with both held, and says what was on its way before anything was answered. */
  const closeWith = async (
    a: string,
    b: string,
  ) => {
    let answer = () => {}
    answers = new Promise((resolve) => (answer = resolve))
    decide(a)
    decide(b)
    fireEvent(window, new Event('pagehide'))
    await tick(0)
    const together = [...sent]
    answer()
    await tick(0)
    expect(sent).toEqual([a, b])
    return together
  }

  it.each([
    ['two adds of one amount', 'add coffee', 'add lunch'],
    ['two bills of one statement', 'markPaid bill', 'markPaid extra'],
    ['a yes, then the payment it keeps added', 'same notice', 'add charge'],
    ['a no, then one of the two added', 'different notice', 'add charge'],
    ['an answer, then another payment of that amount added', 'same notice', 'add twin'],
    ['a wording muted, then a payment worded like it added', 'review gym', 'add snack'],
  ])('%s: the second goes once the first was answered', async (_, a, b) => {
    expect(await closeWith(a, b)).toEqual([a])
  })

  it.each([
    ['an answer, then a payment of another amount added', 'same notice', 'add coffee'],
    ['two adds worded alike', 'add lunch', 'add snack'],
    ['a payment added, then another wording muted', 'add coffee', 'review gym'],
    ['a wording muted, then a payment worded otherwise added', 'review gym', 'add coffee'],
  ])('%s: both are on their way at once', async (_, a, b) => {
    expect(await closeWith(a, b)).toEqual([a, b])
  })
})
