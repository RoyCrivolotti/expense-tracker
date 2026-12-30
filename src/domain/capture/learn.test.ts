import { describe, expect, it } from 'vitest'
import { chooseAmountSlot, learnFromAccept, outcomeOf, pushHadDigits, storedSlots } from './learn'
import type { TemplateFacts } from './learn'
import { readPushSlots } from './slots'
import type { Slot } from './slots'

const FRESH: TemplateFacts = {
  accepts: 0,
  amountSlot: null,
  amountMark: null,
  type: null,
  typeStreak: 0,
  accountId: null,
  ignoredAt: null,
}
const NOW = '2026-03-02T09:00:00.000Z'
const slots = (body: string): Slot[] => readPushSlots('Card payment', body)
const SAVED = { amountCents: 3340, type: 'expense', accountId: 4 }

describe('chooseAmountSlot', () => {
  it('picks the one number slot that reads the saved amount, with the mark that reading assumed', () => {
    expect(chooseAmountSlot(slots('You paid 33,40 EUR at Example Shop, balance 1.020,00 EUR'), 3340)).toEqual({
      index: 4,
      mark: 'comma',
    })
    expect(chooseAmountSlot(slots('You paid 12.50 at Example Shop'), 1250)).toEqual({ index: 4, mark: 'dot' })
  })

  it('compares without the sign, so a negative saved amount still finds its slot', () => {
    expect(chooseAmountSlot(slots('You paid 33,40 EUR'), -3340)).toEqual({ index: 4, mark: 'comma' })
  })

  it('answers nothing when no slot reads the amount', () => {
    expect(chooseAmountSlot(slots('You paid 33,40 EUR'), 3341)).toBeNull()
    expect(chooseAmountSlot(slots('No numbers at all'), 3340)).toBeNull()
  })

  it('answers nothing when two slots read the same cents, rather than guess', () => {
    expect(chooseAmountSlot(slots('You paid 10,00 EUR, of a limit of 10,00 EUR'), 1000)).toBeNull()
  })

  it('answers nothing when one slot has two readings of the same cents', () => {
    const twice: Slot[] = [
      {
        kind: 'number',
        index: 2,
        raw: '1.234',
        currency: null,
        negative: false,
        candidates: [
          { cents: 123400, mark: 'comma' },
          { cents: 123400, mark: 'none' },
        ],
      },
    ]
    expect(chooseAmountSlot(twice, 123400)).toBeNull()
  })

  it('ignores slots that are not numbers, and a number slot stored without candidates', () => {
    const odd = [
      { kind: 'masked-digits', index: 1, digits: '3340' },
      { kind: 'number', index: 3 },
    ] as unknown as Slot[]
    expect(chooseAmountSlot(odd, 3340)).toBeNull()
  })
})

describe('learnFromAccept', () => {
  it('counts the accept, learns slot, mark and type', () => {
    const learned = learnFromAccept(FRESH, slots('You paid 33,40 EUR'), SAVED, true)
    expect(learned).toEqual({
      ...FRESH,
      accepts: 1,
      amountSlot: 4,
      amountMark: 'comma',
      type: 'expense',
      typeStreak: 1,
    })
  })

  it('keeps the slot it had when the saved amount matches no reading', () => {
    const before = { ...FRESH, accepts: 1, amountSlot: 4, amountMark: 'comma' as const, type: 'expense' }
    const learned = learnFromAccept(
      before,
      slots('You paid 33,40 EUR'),
      { ...SAVED, amountCents: 3000, type: 'refund' },
      true,
    )
    expect(learned).toMatchObject({ accepts: 2, amountSlot: 4, amountMark: 'comma', type: 'refund' })
  })

  it('keeps the slot it had on a tie', () => {
    const before = { ...FRESH, amountSlot: 9, amountMark: 'dot' as const }
    const learned = learnFromAccept(
      before,
      slots('You paid 10,00 EUR of 10,00 EUR'),
      { ...SAVED, amountCents: 1000 },
      false,
    )
    expect(learned).toMatchObject({ amountSlot: 9, amountMark: 'dot' })
  })

  it('learns the account only from a push with no card digits', () => {
    expect(learnFromAccept(FRESH, [], SAVED, false).accountId).toBe(4)
    expect(learnFromAccept({ ...FRESH, accountId: 2 }, [], SAVED, true).accountId).toBe(2)
  })

  it('leaves a muted template muted', () => {
    expect(learnFromAccept({ ...FRESH, ignoredAt: NOW }, [], SAVED, false).ignoredAt).toBe(NOW)
  })
})

describe('the type a wording learns', () => {
  /** One bank's purchase in three languages, and another's transfer: the rule reads none of the words. */
  const WORDINGS = [
    'You paid 33,40 EUR at Example Shop',
    'Has pagado 33,40 EUR en Tienda Ejemplo con tu tarjeta *4321',
    'Du har betalat 33,40 kr hos Exempelbutik',
    'Transfer sent: 33.40 USD from your account **0042',
  ]
  const save = (
    facts: TemplateFacts,
    type: string,
    body = WORDINGS[0]!,
  ) => learnFromAccept(facts, slots(body), { ...SAVED, type }, true)
  const after = (
    types: readonly string[],
    body?: string,
  ) => types.reduce((facts, type) => save(facts, type, body), FRESH)
  const times = (
    type: string,
    count: number,
  ) => Array<string>(count).fill(type)

  it('takes the first save, and the latest while no two in a row agreed', () => {
    expect(after(['income'])).toMatchObject({ type: 'income', typeStreak: 1 })
    expect(after(['expense', 'income'])).toMatchObject({ type: 'income', typeStreak: 1 })
    expect(after(['expense', 'income', 'investment'])).toMatchObject({ type: 'investment', typeStreak: 1 })
    expect(after(['refund', 'expense', 'refund', 'expense'])).toMatchObject({ type: 'expense', typeStreak: 1 })
  })

  it.each([
    { settled: 'expense', odd: 'refund', saves: 2 },
    { settled: 'expense', odd: 'refund', saves: 40 },
    { settled: 'investment', odd: 'expense', saves: 2 },
    { settled: 'income', odd: 'refund', saves: 3 },
    { settled: 'refund', odd: 'income', saves: 12 },
  ])('keeps $settled, saved $saves times running, through one save as $odd', ({ settled, odd, saves }) => {
    for (const body of WORDINGS) {
      expect(after([...times(settled, saves), odd], body)).toMatchObject({ type: settled, typeStreak: 1 })
    }
  })

  it('is settled again by the next save of the same type, so odd ones apart never change it', () => {
    const purchases = ['expense', 'expense', 'refund', 'expense', 'refund', 'expense', 'expense', 'refund']
    expect(after(purchases)).toMatchObject({ type: 'expense', typeStreak: 1 })
    expect(after([...purchases, 'expense'])).toMatchObject({ type: 'expense', typeStreak: 2 })
  })

  it('follows a second save running of another type, however long the first was kept', () => {
    for (const saves of [2, 5, 40]) {
      expect(after([...times('expense', saves), 'refund', 'refund'])).toMatchObject({ type: 'refund', typeStreak: 1 })
      // The second need not repeat the first: two saves running that are not the old type are enough to leave it.
      expect(after([...times('expense', saves), 'refund', 'income'])).toMatchObject({ type: 'income', typeStreak: 1 })
    }
    expect(after([...times('expense', 5), 'refund', 'refund', 'refund'])).toMatchObject({
      type: 'refund',
      typeStreak: 2,
    })
  })

  it('takes the next save for a wording taught before its saves were counted', () => {
    const taughtBefore = { ...FRESH, accepts: 40, type: 'refund', typeStreak: 0 }
    expect(save(taughtBefore, 'expense')).toMatchObject({ accepts: 41, type: 'expense', typeStreak: 1 })
    expect(save(taughtBefore, 'refund')).toMatchObject({ type: 'refund', typeStreak: 1 })
  })

  it.each(['-47,15', '+47,15', '−47.15'])('is not touched by a push whose amount is written %s', (written) => {
    const signed = slots(`There has been a movement of ${written} EUR in your account **1234`)
    for (const before of [
      FRESH,
      after(['income']),
      after(['income', 'income']),
      after(['income', 'income', 'refund']),
    ]) {
      const learned = learnFromAccept(before, signed, { ...SAVED, amountCents: 4715, type: 'expense' }, true)
      expect(learned).toMatchObject({ accepts: before.accepts + 1, type: before.type, typeStreak: before.typeStreak })
    }
  })
})

describe('outcomeOf', () => {
  const shown = { amountCents: 3340, suggestedType: 'expense', accountId: 4, description: 'Coffee', categoryId: 2 }
  const saved = { amountCents: 3340, type: 'expense', accountId: 4, description: 'Coffee', categoryId: 2 }

  it('is added-as-is when every field is the one shown, the description compared trimmed', () => {
    expect(outcomeOf(shown, saved)).toBe('added-as-is')
    expect(outcomeOf(shown, { ...saved, description: ' Coffee ' })).toBe('added-as-is')
  })

  it('compares the amount without its sign, so an investment taken back out matches', () => {
    expect(
      outcomeOf({ ...shown, suggestedType: 'investment' }, { ...saved, type: 'investment', amountCents: -3340 }),
    ).toBe('added-as-is')
  })

  it('names each field the person changed, in a fixed order', () => {
    expect(outcomeOf(shown, { ...saved, amountCents: 3000 })).toBe('edited:amount')
    expect(outcomeOf(shown, { ...saved, description: 'coffee' })).toBe('edited:description')
    expect(outcomeOf(shown, { amountCents: 1, type: 'refund', accountId: 5, description: 'Tea', categoryId: 3 })).toBe(
      'edited:amount,type,account,description,category',
    )
  })

  it('counts a field the card left empty as changed', () => {
    const empty = { amountCents: null, suggestedType: null, accountId: null, description: '', categoryId: null }
    expect(outcomeOf(empty, saved)).toBe('edited:amount,type,account,description,category')
  })

  it('is linked or dismissed for those decisions', () => {
    expect(outcomeOf(shown, 'linked')).toBe('linked')
    expect(outcomeOf(shown, 'dismissed')).toBe('dismissed')
  })
})

describe('pushHadDigits', () => {
  const masked: Slot[] = [{ kind: 'masked-digits', index: 3, digits: '4321' }]

  it('is true for stored card digits, or a masked-digits slot, alone or together', () => {
    expect(pushHadDigits('4321', [])).toBe(true)
    expect(pushHadDigits(null, masked)).toBe(true)
    expect(pushHadDigits('4321', masked)).toBe(true)
  })

  it('is false with neither', () => {
    expect(pushHadDigits(null, slots('You paid 33,40 EUR'))).toBe(false)
  })
})

describe('storedSlots', () => {
  it('reads the stored list, and treats anything else as no slots', () => {
    expect(storedSlots('[{"kind":"code","index":3}]')).toEqual([{ kind: 'code', index: 3 }])
    expect(storedSlots(null)).toEqual([])
    expect(storedSlots('{"kind":"code"}')).toEqual([])
    expect(storedSlots('not json')).toEqual([])
  })
})
