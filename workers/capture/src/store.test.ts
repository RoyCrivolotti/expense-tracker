import { describe, expect, it } from 'vitest'
import { currencyAmount, learnFromAccept, readPushSlots, suggestFor } from '#src/domain/capture/index.ts'
import type { Slot, StoredSlot, TemplateFacts } from '#src/domain/capture/index.ts'
import { firstCharacters, slotsJson, slotsToStore } from './store'

const code = (index: number): Slot => ({ kind: 'code', index })

describe('slotsJson', () => {
  it('writes every slot when they fit', () => {
    const slots = readPushSlots('Card payment', 'Paid 12,50 EUR with card **4821 on 2026-11-03')
    expect(JSON.parse(slotsJson(slots))).toEqual(slots)
    expect(slotsJson([])).toBe('[]')
  })

  it('keeps the longest run from the start that fits 2,000 characters, and is still valid JSON', () => {
    const slots = Array.from({ length: 3000 }, (_, i) => code(i))
    const json = slotsJson(slots)
    expect(json.length).toBeLessThanOrEqual(2000)
    const kept = JSON.parse(json) as Slot[]
    expect(kept).toEqual(slots.slice(0, kept.length))
    // One more slot would not have fitted.
    expect(JSON.stringify(slots.slice(0, kept.length + 1)).length).toBeGreaterThan(2000)
  })

  it('stops at a slot too long for the column rather than skip it', () => {
    const huge: Slot = {
      kind: 'number',
      index: 1,
      raw: '9'.repeat(2500),
      candidates: [],
      currency: null,
      negative: false,
    }
    expect(slotsJson([code(0), huge, code(2)])).toBe(JSON.stringify([code(0)]))
  })
})

/** Invented pushes with every kind of number a bank writes beside the amount. */
const PUSHES: Array<[string, string]> = [
  ['Compra con tarjeta', 'Has pagado 12,50 EUR en Tienda Uno con tu tarjeta **4821 el 03/11/2026'],
  ['Card payment', 'Paid 12,50 EUR at Shop 24 with card ending ****4821, code 734512, 3 points earned'],
  ['Saldo bajo', 'Tu saldo es 41,07 EUR en la cuenta **0042'],
  ['Movimiento', 'Movimiento de -47,15 EUR en la cuenta **0042. Saldo 1.834,20'],
  ['Cargo de 18,20 EUR', 'Corner Cafe 9. Saldo 1834,20'],
  ['Bizum recibido', 'Has recibido +20,00 EUR de Ana Ejemplo. Concepto: 2 cenas'],
  ['Transfer', 'You sent 650,00 EUR to Marta Ficticia on 2026-11-01, ref 88213'],
  ['Compra', 'Compra de 9,99 EUR y 9,99 EUR en Kiosko Luna'],
]

const NOTHING_LEARNED: TemplateFacts = {
  accepts: 0,
  amountSlot: null,
  amountMark: null,
  type: null,
  typeStreak: 0,
  accountId: null,
  ignoredAt: null,
}

describe('slotsToStore', () => {
  it('keeps the amount and where the card was, and no other number, date, code or digit', () => {
    const slots = readPushSlots(...PUSHES[1]!)
    const stored = slotsToStore(slots)

    expect(stored).toEqual([
      currencyAmount(slots),
      { kind: 'masked-digits', index: slots.find((s) => s.kind === 'masked-digits')!.index },
    ])
    expect(stored.filter((s) => s.kind === 'number').map((s) => s.raw)).toEqual(['12,50'])
    expect(slotsJson(stored)).not.toMatch(/4821|734512|"digits"|"date"|"code"/)
  })

  it('keeps a low balance, since it is the amount', () => {
    const stored = slotsToStore(readPushSlots(...PUSHES[2]!))
    expect(stored.filter((s) => s.kind === 'number').map((s) => s.raw)).toEqual(['41,07'])
  })

  it.each(PUSHES)('gives the same suggestion and teaches the same as every slot: %s', (title, body) => {
    const slots = readPushSlots(title, body)
    const stored = slotsToStore(slots)
    const cents = currencyAmount(slots)?.candidates[0]?.cents ?? null
    const input = { amountCents: cents, accountId: null, suggestedType: null }
    const suggested = (facts: TemplateFacts) => suggestFor({ ...input, slots: stored }, facts, [])
    // Every reading of every number: the amount, and others a person might have saved instead.
    const readings = slots.flatMap((s) => (s.kind === 'number' ? s.candidates.map((c) => c.cents) : []))
    for (const amountCents of [...new Set([cents ?? 100, ...readings, 777])]) {
      for (const [type, hadDigits] of [
        ['expense', true],
        ['income', false],
      ] as const) {
        const saved = { amountCents, type, accountId: 2 }
        const taught = learnFromAccept(NOTHING_LEARNED, slots, saved, hadDigits)
        const fromStored = learnFromAccept(NOTHING_LEARNED, stored, saved, hadDigits)
        expect(suggested(fromStored)).toEqual(suggestFor({ ...input, slots }, taught, []))
        expect(suggested(taught)).toEqual(suggestFor({ ...input, slots }, taught, []))
        // A number without a currency is no longer learned as the amount's place; it is never read as the amount.
        if (amountCents === cents || !readings.includes(amountCents)) expect(fromStored).toEqual(taught)
      }
    }
  })
})

describe('an amount saved that only a number without a currency held', () => {
  // An overdrawn account: the balance carries the currency and a minus, the money received has neither.
  const push = ['Bizum recibido', 'Has recibido 500,00 de Ana Ejemplo. Saldo -120,00 EUR'] as const
  const next = ['Bizum recibido', 'Has recibido 80,00 de Ana Ejemplo. Saldo 380,00 EUR'] as const
  const saved = { amountCents: 50_000, type: 'income', accountId: 2 }

  it('no longer teaches the type, since the balance’s minus is the sign read', () => {
    const slots = readPushSlots(...push)
    expect(learnFromAccept(NOTHING_LEARNED, slots, saved, false)).toMatchObject({ amountSlot: 4, type: 'income' })
    expect(learnFromAccept(NOTHING_LEARNED, slotsToStore(slots), saved, false)).toMatchObject({
      amountSlot: null,
      type: null,
    })
  })

  it('so the next push of the wording is suggested with no type until one with an unsigned balance is added', () => {
    const later = readPushSlots(...next)
    const input = { amountCents: 38_000, accountId: null, suggestedType: null }
    const taught = (slots: readonly StoredSlot[]) => learnFromAccept(NOTHING_LEARNED, slots, saved, false)
    const all = readPushSlots(...push)
    expect(suggestFor({ ...input, slots: later }, taught(all), []).type).toBe('income')
    expect(suggestFor({ ...input, slots: slotsToStore(later) }, taught(slotsToStore(all)), []).type).toBeNull()
    const again = learnFromAccept(
      taught(slotsToStore(all)),
      slotsToStore(later),
      { ...saved, amountCents: 8_000 },
      false,
    )
    expect(suggestFor({ ...input, slots: slotsToStore(later) }, again, []).type).toBe('income')
  })
})

describe('firstCharacters', () => {
  it('counts a character outside the basic plane as one, as the database does', () => {
    const text = `${'😀'.repeat(3)}${'a'.repeat(300)}`
    const cut = firstCharacters(text, 200)
    expect(Array.from(cut)).toHaveLength(200)
    expect(cut.startsWith('😀😀😀a')).toBe(true)
    expect(text.slice(0, 200)).not.toBe(cut)
  })

  it('leaves a short text as it is', () => {
    expect(firstCharacters('Tienda Uno', 200)).toBe('Tienda Uno')
    expect(firstCharacters('', 200)).toBe('')
  })
})
