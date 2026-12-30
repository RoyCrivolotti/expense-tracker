import { describe, expect, it } from 'vitest'
import type { TemplateFacts } from './learn'
import type { NumberSlot, Slot } from './slots'
import { suggestFor, type JoinedPush, type MerchantRow, type SuggestionInput } from './suggestion'

const facts = (over: Partial<TemplateFacts> = {}): TemplateFacts => ({
  accepts: 1,
  amountSlot: null,
  amountMark: null,
  type: null,
  typeStreak: 0,
  accountId: null,
  ignoredAt: null,
  ...over,
})

const amount = (
  index: number,
  candidates: NumberSlot['candidates'],
  currency: string | null = 'EUR',
): NumberSlot => ({
  kind: 'number',
  index,
  raw: '',
  candidates,
  currency,
  negative: false,
})

const rec = (over: Partial<SuggestionInput> = {}): SuggestionInput => ({
  amountCents: 1250,
  accountId: null,
  suggestedType: 'expense',
  slots: [amount(2, [{ cents: 1250, mark: 'comma' }])],
  ...over,
})

const row = (
  description: string,
  votes: number,
  over: Partial<MerchantRow> = {},
): MerchantRow => ({
  amountCents: -1,
  description,
  categoryId: 1,
  votes,
  lastSeen: '2026-11-01T10:00:00.000Z',
  ...over,
})

describe('suggestFor, the description and category', () => {
  it('prefers the rows at the payment’s price over the rows at any price', () => {
    const rows = [
      row('Music', 5, { categoryId: 2 }),
      row('Video', 2, { amountCents: 1250, categoryId: 3 }),
      row('Video', 2, { categoryId: 3 }),
    ]
    expect(suggestFor(rec(), facts(), rows)).toMatchObject({
      description: 'Video',
      categoryId: 3,
      sightings: 2,
      settled: true,
    })
  })

  it('lets a thin price row that agrees with the settled history give way to every price', () => {
    const rows = [row('Coffee', 10), row('Coffee', 1, { amountCents: 1250 })]
    expect(suggestFor(rec(), facts(), rows)).toMatchObject({ description: 'Coffee', sightings: 10, settled: true })
  })

  it('keeps a thin price row that names something else, but never settles on it', () => {
    const rows = [row('Coffee', 10), row('Cake', 1, { amountCents: 1250, categoryId: 5 })]
    expect(suggestFor(rec(), facts(), rows)).toMatchObject({
      description: 'Cake',
      categoryId: 5,
      sightings: 1,
      settled: false,
    })
  })

  it('uses every price when neither is settled, and the price row when every price has none', () => {
    expect(suggestFor(rec(), facts(), [row('Coffee', 1), row('Cake', 1, { amountCents: 1250 })])).toMatchObject({
      description: 'Coffee',
      sightings: 1,
    })
    expect(suggestFor(rec(), facts(), [row('Cake', 1, { amountCents: 1250 })])).toMatchObject({
      description: 'Cake',
      sightings: 1,
      settled: false,
    })
  })

  it('falls back to the rows at any price when the price has none', () => {
    const rows = [row('Coffee', 3), row('Coffee', 3, { amountCents: 340 }), row('Lunch', 1)]
    expect(suggestFor(rec(), facts(), rows)).toMatchObject({ description: 'Coffee', sightings: 4, settled: true })
  })

  it('settles only on a strict lead of at least two votes', () => {
    expect(suggestFor(rec(), facts(), [row('Coffee', 2), row('Lunch', 2)]).settled).toBe(false)
    expect(suggestFor(rec(), facts(), [row('Coffee', 1)])).toMatchObject({
      description: 'Coffee',
      sightings: 1,
      settled: false,
    })
    expect(suggestFor(rec(), facts(), [row('Coffee', 3), row('Lunch', 2)]).settled).toBe(true)
  })

  it('breaks a tie to the more recently used description', () => {
    const rows = [
      row('Coffee', 2, { lastSeen: '2026-10-01' }),
      row('Lunch', 2, { lastSeen: '2026-11-01', categoryId: 9 }),
    ]
    expect(suggestFor(rec(), facts(), rows)).toMatchObject({ description: 'Lunch', categoryId: 9, settled: false })
  })

  it('sums the votes of spellings that fold alike and shows the latest spelling with its category', () => {
    const rows = [
      row('cafe', 1, { lastSeen: '2026-10-01', categoryId: 1 }),
      row('Café', 1, { lastSeen: '2026-11-01', categoryId: 4 }),
      row('Lunch', 1),
    ]
    expect(suggestFor(rec(), facts(), rows)).toMatchObject({
      description: 'Café',
      categoryId: 4,
      sightings: 3,
      settled: true,
    })
  })

  it('suggests no description with no history, and none at a price for a payment of no amount', () => {
    expect(suggestFor(rec(), facts(), [])).toMatchObject({
      description: null,
      categoryId: null,
      sightings: 0,
      settled: false,
    })
    const noAmount = rec({ amountCents: null, slots: [] })
    expect(suggestFor(noAmount, facts(), [row('Video', 3, { amountCents: 1250 }), row('Music', 1)]).description).toBe(
      'Music',
    )
  })
})

describe('suggestFor, a bank text saved before only under another spelling of the shop', () => {
  const elsewhere = [row('Bakery', 5, { categoryId: 4 }), row('Bakery', 5, { amountCents: 1250, categoryId: 4 })]

  it('fills from the other spellings when this one has nothing, and never calls it settled', () => {
    expect(suggestFor(rec(), facts(), [], elsewhere)).toMatchObject({
      description: 'Bakery',
      categoryId: 4,
      sightings: 5,
      settled: false,
      otherSpelling: true,
    })
  })

  it('reads them by the same vote when one name is settled among several: the price first, then the most votes', () => {
    const mixed = [
      row('Bakery', 5),
      row('Bakery cake', 2, { amountCents: 1250 }),
      row('Bakery cake', 2),
      row('Old name', 1, { lastSeen: '2025-01-01T10:00:00.000Z' }),
    ]
    expect(suggestFor(rec(), facts(), [], mixed).description).toBe('Bakery cake')
    expect(suggestFor(rec({ amountCents: 900, slots: [] }), facts(), [], mixed).description).toBe('Bakery')
  })

  it('lends one name saved once, and no name when the other spellings disagree with none ahead', () => {
    expect(suggestFor(rec(), facts(), [], [row('Bakery', 1)])).toMatchObject({
      description: 'Bakery',
      sightings: 1,
      otherSpelling: true,
    })
    for (const split of [
      [row('Shop lunch', 1), row('Shop dinner', 1)],
      [row('Shop lunch', 2), row('Shop dinner', 2)],
      [row('Shop lunch', 1), row('Shop dinner', 1), row('Shop groceries', 1)],
    ]) {
      const got = suggestFor(rec(), facts(), [], split)
      expect(got).toMatchObject({ description: null, categoryId: null, sightings: 0, settled: false })
      expect(got.otherSpelling).toBeUndefined()
    }
    // One ahead by two votes is settled, and is lent.
    expect(suggestFor(rec(), facts(), [], [row('Shop lunch', 2), row('Shop dinner', 1)]).description).toBe('Shop lunch')
  })

  it('keeps what this exact text was saved as, however little, whatever the other spellings say', () => {
    const own = [row('Bakery north stand', 1, { categoryId: 2 })]
    const got = suggestFor(rec(), facts(), own, elsewhere)
    expect(got).toMatchObject({ description: 'Bakery north stand', categoryId: 2, sightings: 1, settled: false })
    expect(got.otherSpelling).toBeUndefined()
  })

  it('lets this text settle by its own votes alone', () => {
    const own = [row('Bakery north stand', 2)]
    const got = suggestFor(rec(), facts(), own, elsewhere)
    expect(got).toMatchObject({ description: 'Bakery north stand', settled: true })
    expect(got.otherSpelling).toBeUndefined()
  })

  it('lists every name saved for the shop, the suggested one first, and none when nothing was saved', () => {
    const own = [row('Bakery north stand', 1, { categoryId: 2, lastSeen: '2026-11-05T10:00:00.000Z' })]
    expect(suggestFor(rec(), facts(), own, elsewhere).names).toEqual({
      shown: [
        { description: 'Bakery north stand', categoryId: 2, exact: true },
        { description: 'Bakery', categoryId: 4, exact: false },
      ],
      total: 2,
    })
    // Names that disagree lend no description, and are all listed for the person to pick.
    const split = [row('Shop lunch', 1), row('Shop dinner', 1, { lastSeen: '2026-11-02T10:00:00.000Z' })]
    expect(suggestFor(rec(), facts(), [], split)).toMatchObject({
      description: null,
      names: { shown: [{ description: 'Shop dinner' }, { description: 'Shop lunch' }], total: 2 },
    })
    expect(suggestFor(rec(), facts(), [], [])).not.toHaveProperty('names')
  })

  it('suggests nothing when neither has anything', () => {
    const got = suggestFor(rec(), facts(), [], [])
    expect(got).toMatchObject({ description: null, sightings: 0, settled: false })
    expect(got.otherSpelling).toBeUndefined()
  })
})

describe('suggestFor, the type and account', () => {
  it('takes the type the template learned, else the first guess', () => {
    expect(suggestFor(rec(), facts({ type: 'refund' }), []).type).toBe('refund')
    expect(suggestFor(rec({ suggestedType: 'income' }), facts(), []).type).toBe('income')
    expect(suggestFor(rec({ suggestedType: null }), null, []).type).toBeNull()
  })

  it('is a refund only when that is what the wording learned: no sign, joined push or first guess makes one', () => {
    const learnable = [null, 'expense', 'income', 'investment', 'refund'] as const
    const written = (raw: string): NumberSlot => ({ ...amount(2, [{ cents: 1250, mark: 'comma' }]), raw })
    const pushes = learnable.flatMap((type) => ['12,50', '+12,50', '-12,50'].map((raw) => ({ type, raw })))
    for (const own of pushes) {
      for (const other of pushes) {
        const joined = [{ slots: [written(other.raw)], template: facts({ type: other.type }) }]
        const { type } = suggestFor(rec({ slots: [written(own.raw)], joined }), facts({ type: own.type }), [])
        // A minus on the push's own amount is money out, whatever was learned.
        const learnedRefund = own.type === 'refund' && own.raw !== '-12,50'
        expect(type === 'refund', JSON.stringify({ own, other })).toBe(learnedRefund)
      }
    }
  })

  it('ignores a learned type a suggestion cannot carry', () => {
    expect(suggestFor(rec(), facts({ type: 'transfer' }), []).type).toBe('expense')
  })

  it('takes the card’s account, else the template’s', () => {
    expect(suggestFor(rec({ accountId: 4 }), facts({ accountId: 9 }), []).accountId).toBe(4)
    expect(suggestFor(rec(), facts({ accountId: 9 }), []).accountId).toBe(9)
    expect(suggestFor(rec(), null, []).accountId).toBeNull()
  })
})

describe('suggestFor, the direction of a push that states none', () => {
  /** A currency-marked amount written as `raw`, with or without a sign. */
  const written = (
    raw: string,
    cents: number,
  ): NumberSlot => ({ ...amount(2, [{ cents, mark: 'comma' }]), raw })
  const joined = (
    raw: string,
    cents: number,
    learned: string | null = null,
  ): JoinedPush => ({ slots: [written(raw, cents)], template: learned === null ? null : facts({ type: learned }) })
  const unsigned = (
    cents: number,
    over: Partial<SuggestionInput> = {},
  ) => rec({ amountCents: cents, slots: [written(String(cents), cents)], ...over })

  it.each([
    ['a learned income', '18,00', 1800, 'income', 'income'],
    ['a learned refund, as money in', '1.234,56', 123456, 'refund', 'income'],
    ['a plus', '+0,99', 99, null, 'income'],
    ['a learned expense', '42,10', 4210, 'expense', 'expense'],
    ['a learned investment, as money out', '300,00', 30000, 'investment', 'expense'],
  ])('takes the direction of a joined push with %s', (_, raw, cents, learned, type) => {
    expect(suggestFor(unsigned(cents, { joined: [joined(raw, cents, learned)] }), null, []).type).toBe(type)
    expect(
      suggestFor(unsigned(cents, { joined: [joined(raw, cents, learned)] }), facts({ accepts: 0 }), []),
    ).toMatchObject({
      type,
      reasons: ['new-shape'],
    })
  })

  it('fills from a joined push’s learned type only while the payment’s own wording is new', () => {
    const learned = [joined('18,00', 1800, 'income')]
    // Accepted before, but only with a sign, so it taught no type: one tap could add it, and a learned type is too weak.
    expect(suggestFor(unsigned(1800, { joined: learned }), facts({ accepts: 2 }), [])).toMatchObject({
      type: 'expense',
      reasons: [],
    })
    expect(suggestFor(unsigned(1800, { joined: [joined('+18,00', 1800)] }), facts({ accepts: 2 }), [])).toMatchObject({
      type: 'income',
      reasons: [],
    })
    expect(suggestFor(unsigned(1800, { joined: learned }), facts({ accepts: 0 }), []).type).toBe('income')
  })

  it('reads a joined push’s sign before its learned type', () => {
    expect(suggestFor(unsigned(735, { joined: [joined('+7,35', 735, 'expense')] }), null, []).type).toBe('income')
    expect(suggestFor(unsigned(735, { joined: [joined('-7,35', 735, 'income')] }), null, []).type).toBe('expense')
  })

  it('carries the direction only, never the joined wording’s type', () => {
    expect(suggestFor(unsigned(500, { joined: [joined('5,00', 500, 'refund')] }), null, []).type).toBe('income')
    expect(suggestFor(unsigned(500, { joined: [joined('5,00', 500, 'investment')] }), null, []).type).toBe('expense')
  })

  it('keeps the first guess when no joined push states a direction', () => {
    expect(suggestFor(unsigned(6420), null, []).type).toBe('expense')
    expect(suggestFor(unsigned(6420, { joined: [joined('64,20', 6420)] }), null, []).type).toBe('expense')
    expect(suggestFor(unsigned(6420, { joined: [joined('64,20', 6420, 'transfer')] }), null, []).type).toBe('expense')
  })

  it('keeps the first guess when the joined pushes disagree, and fills when the ones that state agree', () => {
    const disagree = [joined('7,35', 735, 'income'), joined('7,35', 735, 'expense')]
    expect(suggestFor(unsigned(735, { joined: disagree }), null, []).type).toBe('expense')
    const agree = [joined('7,35', 735), joined('+7,35', 735), joined('7,35', 735, 'refund')]
    expect(suggestFor(unsigned(735, { joined: agree }), null, []).type).toBe('income')
  })

  it('never overrides a direction the push states itself', () => {
    const income = [joined('+18,00', 1800, 'income')]
    const expense = [joined('-18,00', 1800, 'expense')]
    expect(suggestFor(unsigned(1800, { joined: income }), facts({ type: 'expense' }), []).type).toBe('expense')
    expect(suggestFor(unsigned(1800, { joined: income }), facts({ type: 'investment' }), []).type).toBe('investment')
    expect(suggestFor(unsigned(1800, { joined: expense }), facts({ type: 'income' }), []).type).toBe('income')
    const minus = rec({ amountCents: 1800, slots: [written('-18,00', 1800)], joined: income })
    expect(suggestFor(minus, null, []).type).toBe('expense')
    const plus = rec({ amountCents: 1800, slots: [written('+18,00', 1800)], suggestedType: 'expense', joined: expense })
    expect(suggestFor(plus, null, []).type).toBe('income')
  })

  it('fills a first guess of none as well', () => {
    const none = unsigned(250, { suggestedType: null, joined: [joined('2,50', 250, 'income')] })
    expect(suggestFor(none, null, []).type).toBe('income')
  })
})

describe('suggestFor, the amount', () => {
  const two: Slot[] = [
    amount(2, [{ cents: 1250, mark: 'comma' }]),
    amount(6, [
      { cents: 123400, mark: 'comma' },
      { cents: 123, mark: 'dot', ambiguous: true },
    ]),
  ]

  it('reads the slot and mark the template learned, and says the amount was re-read', () => {
    const s = suggestFor(rec({ slots: two }), facts({ amountSlot: 6, amountMark: 'dot' }), [])
    expect(s).toMatchObject({ amountCents: 123, reasons: ['amount-relearned'] })
  })

  it('takes the only reading when the learned mark is not among them', () => {
    const slots = [amount(6, [{ cents: 500, mark: 'none' }])]
    expect(suggestFor(rec({ slots }), facts({ amountSlot: 6, amountMark: 'comma' }), []).amountCents).toBe(500)
  })

  it('keeps the first reading when the learned slot reads the same', () => {
    expect(suggestFor(rec({ slots: two }), facts({ amountSlot: 2, amountMark: 'comma' }), [])).toMatchObject({
      amountCents: 1250,
      reasons: [],
    })
  })

  it('keeps the first reading when the learned position holds no number with a currency marker', () => {
    const moved: Slot[] = [
      amount(2, [{ cents: 1250, mark: 'comma' }]),
      amount(6, [{ cents: 4200, mark: 'none' }], null),
      { kind: 'masked-digits', index: 7, digits: '1234' },
    ]
    expect(suggestFor(rec({ slots: moved }), facts({ amountSlot: 6, amountMark: 'none' }), []).amountCents).toBe(1250)
    expect(suggestFor(rec({ slots: moved }), facts({ amountSlot: 7, amountMark: 'none' }), []).amountCents).toBe(1250)
    expect(suggestFor(rec({ slots: moved }), facts({ amountSlot: 9, amountMark: 'none' }), []).amountCents).toBe(1250)
  })

  it('looks up the price rows at the re-read amount', () => {
    const s = suggestFor(rec({ slots: two }), facts({ amountSlot: 6, amountMark: 'dot' }), [
      row('Parking', 2, { amountCents: 123 }),
      row('Coffee', 5),
    ])
    expect(s.description).toBe('Parking')
  })
})

describe('suggestFor, the reasons', () => {
  it('flags a wording the person has never accepted, or a push with no template', () => {
    expect(suggestFor(rec(), facts({ accepts: 0 }), []).reasons).toEqual(['new-shape'])
    expect(suggestFor(rec(), null, []).reasons).toEqual(['new-shape'])
    expect(suggestFor(rec(), facts({ accepts: 1 }), []).reasons).toEqual([])
  })
})
