import { paymentDirection, type Direction } from './direction'
import { signedDirection } from './sign'
import type { TemplateFacts } from './learn'
import { ANY_AMOUNT } from './merchants'
import { MIN_SIGHTINGS } from './review'
import { savedNames, type SavedNames } from './savedNames'
import type { StoredSlot } from './slots'
import { foldTitle } from './text'
import type { SuggestedType } from './types'

/**
 * Why a suggestion needs a look that the push alone would not show: the person has never accepted a push of this
 * wording, or the amount the template learned to read differs from the one the push was first read with.
 */
export type SuggestionReason = 'new-shape' | 'amount-relearned'

/**
 * What a captured push should become, from the person's own decisions on earlier pushes. Worked out when the list is
 * read and never stored, so it always follows what was learned last.
 */
export interface Suggestion {
  /** The person's own description for the merchant, or null when they have given it none yet. */
  description: string | null
  categoryId: number | null
  type: SuggestedType | null
  accountId: number | null
  amountCents: number | null
  /** Votes behind `description`: at the payment's price when that price has any, else at every price. */
  sightings: number
  /** The description leads every other strictly and has at least `MIN_SIGHTINGS` votes. */
  settled: boolean
  /**
   * True when the description was never saved for this bank text, only for another spelling of the same shop
   * (`shopKeyOf`). It fills the form and is never enough for one tap: it is not `settled`, whatever its votes.
   */
  otherSpelling?: boolean
  /**
   * Every name the shop's payments were saved under before, under this bank text or another spelling of it, for the
   * person to pick from. Absent when nothing was saved. It never makes a payment ready for one tap, or less ready.
   */
  names?: SavedNames
  reasons: SuggestionReason[]
}

/** Another push of the same movement, joined to the recommendation after the push that made it (`sameMovement`). */
export interface JoinedPush {
  slots: readonly StoredSlot[]
  /** What its template has learned, or null when it has none. */
  template: TemplateFacts | null
}

/** The recommendation as the Worker first read it, the slots of the push behind it, and the pushes joined to it. */
export interface SuggestionInput {
  amountCents: number | null
  accountId: number | null
  suggestedType: SuggestedType | null
  slots: readonly StoredSlot[]
  /** Read only for the direction, when the push behind the recommendation states none. Absent is none joined. */
  joined?: readonly JoinedPush[]
}

/** One row of the person's memory of a merchant (`capture_merchants`). */
export interface MerchantRow {
  /** The price the row counts, or `ANY_AMOUNT`. */
  amountCents: number
  description: string
  categoryId: number | null
  votes: number
  lastSeen: string
}

/** What a person's memory holds for one bank text: what was saved under it, and under other spellings of the same shop. */
export interface MerchantMemory {
  exact: MerchantRow[]
  otherSpellings: MerchantRow[]
}

const SUGGESTED_TYPES: ReadonlySet<string> = new Set<SuggestedType>(['expense', 'income', 'investment', 'refund'])

/** The type the template learned, when it is one a suggestion can carry. */
function learnedType(template: TemplateFacts | null): SuggestedType | null {
  const learned = template?.type
  return learned != null && SUGGESTED_TYPES.has(learned) ? (learned as SuggestedType) : null
}

/**
 * The amount the template learned to read, when it reads one: the number at the learned slot with the learned decimal
 * mark, or its only reading. Only a number with a currency marker counts. The slot is a token position, and a merchant
 * of another length moves the numbers after it, so a position that now holds some other number must not be read.
 */
function learnedAmount(
  template: TemplateFacts | null,
  slots: readonly StoredSlot[],
): number | null {
  if (template?.amountSlot == null) return null
  const slot = slots.find((s) => s.index === template.amountSlot)
  if (slot?.kind !== 'number' || slot.currency === null) return null
  const reading =
    slot.candidates.find((c) => c.mark === template.amountMark) ??
    (slot.candidates.length === 1 ? slot.candidates[0] : undefined)
  return reading?.cents ?? null
}

const isNewer = (
  a: MerchantRow,
  b: MerchantRow,
) => a.lastSeen > b.lastSeen || (a.lastSeen === b.lastSeen && a.votes > b.votes)

/**
 * The description the rows vote for. Descriptions are compared folded (case and accents) and their votes summed, and
 * the label is the most recently used spelling, with its category. Most votes wins, a tie to the more recently used.
 * It is settled under the rule the phone's own history uses (`review.ts`), with votes standing in for typed rows.
 */
function vote(
  rows: readonly MerchantRow[],
): Pick<Suggestion, 'description' | 'categoryId' | 'sightings' | 'settled'> | null {
  if (rows.length === 0) return null
  const groups = new Map<string, { votes: number; newest: MerchantRow }>()
  for (const row of rows) {
    const key = foldTitle(row.description)
    const held = groups.get(key)
    if (!held) groups.set(key, { votes: row.votes, newest: row })
    else groups.set(key, { votes: held.votes + row.votes, newest: isNewer(row, held.newest) ? row : held.newest })
  }
  const ranked = [...groups.values()].sort((a, b) => b.votes - a.votes || (isNewer(b.newest, a.newest) ? 1 : -1))
  const [first, second] = ranked as [(typeof ranked)[number], (typeof ranked)[number] | undefined]
  return {
    description: first.newest.description,
    categoryId: first.newest.categoryId,
    sightings: ranked.reduce((sum, g) => sum + g.votes, 0),
    settled: first.votes >= MIN_SIGHTINGS && first.votes > (second?.votes ?? 0),
  }
}

/**
 * What a push should become. The amount is the one the template learned to read when it reads one, else the first
 * reading. The description and category come from the merchant's rows at the payment's price when it has any, since one
 * merchant name can stand for several fixed prices, else from its rows at any price, else none, and the app falls back
 * to the phone's own history and then the bank's text. The type is the template's, else the first guess, unless the
 * amount's own sign says otherwise (`typeOf`). A push with neither a sign nor a learned type takes the direction its
 * joined pushes agree on (`joinedDirection`). The account
 * is the card's link, else the template's.
 *
 * `template` is null when the push has no template; that counts as one the person never accepted, so one tap never
 * adds a push of a wording before the person has accepted one. `merchantRows` are the rows of this push's merchant only:
 * what was saved for its exact bank text. `otherSpellings` are the rows saved for other texts of the same shop
 * (`shopKeyOf`), a wider and weaker source that speaks only when the exact text has nothing (`fromOtherSpellings`).
 */
export function suggestFor(
  rec: SuggestionInput,
  template: TemplateFacts | null,
  merchantRows: readonly MerchantRow[],
  otherSpellings: readonly MerchantRow[] = [],
): Suggestion {
  const learned = learnedAmount(template, rec.slots)
  const amountCents = learned ?? rec.amountCents
  const sign = signOf(rec.slots, template)
  const reasons = reasonsOf(template, learned, rec.amountCents)
  const described =
    merchantRows.length > 0
      ? merchantDescription(merchantRows, amountCents)
      : fromOtherSpellings(otherSpellings, amountCents)
  const names = savedNames(merchantRows, otherSpellings, described.description)
  return {
    ...described,
    ...(names ? { names } : {}),
    type:
      sign === null && learnedType(template) === null
        ? filledType(rec.suggestedType, joinedDirection(rec.joined ?? [], reasons.includes('new-shape')))
        : typeOf(template, rec.suggestedType, sign),
    accountId: rec.accountId ?? template?.accountId ?? null,
    amountCents,
    reasons,
  }
}

/**
 * True when the description is the name of the only save there is for this bank text. Every save votes once at any
 * price, so one save leaves exactly one name saved for this text (`names`), and it is the description. A description
 * read from one save at the payment's price, beside another name the text has at any price, is one save of several and
 * is not this.
 */
export function savedOnce(s: Suggestion): boolean {
  if (s.description === null || s.sightings !== 1 || s.otherSpelling === true) return false
  const exact = s.names?.shown.filter((name) => name.exact) ?? []
  return exact.length === 1 && foldTitle(exact[0]!.description) === foldTitle(s.description)
}

/**
 * True when payments of this bank text were saved under two names or more. A name saved only for another spelling does
 * not count: that text may be another company's (`shopKeyOf`).
 */
export function savedUnderMany(s: Suggestion): boolean {
  return (s.names?.shown.filter((name) => name.exact).length ?? 0) > 1
}

const NO_DESCRIPTION = { description: null, categoryId: null, sightings: 0, settled: false }

/**
 * The description and category from the merchant's rows at this price or at any price. The price's rows win when they
 * are settled, or when they name something other than the settled winner at any price: a subscription at a fixed price
 * that shares its merchant's name with other purchases. Otherwise a thin price row would hide what the merchant's whole
 * history agrees on (one add at 3,40 against ten at other prices), so the rows at any price speak.
 */
function merchantDescription(
  rows: readonly MerchantRow[],
  amountCents: number | null,
) {
  const atPrice = amountCents === null ? null : vote(rows.filter((r) => r.amountCents === amountCents))
  const anyPrice = vote(rows.filter((r) => r.amountCents === ANY_AMOUNT))
  const differs =
    atPrice !== null &&
    anyPrice?.settled === true &&
    foldTitle(atPrice.description ?? '') !== foldTitle(anyPrice.description ?? '')
  if (atPrice?.settled || differs) return atPrice
  return anyPrice ?? atPrice ?? NO_DESCRIPTION
}

/**
 * The description and category for a bank text nothing was saved under, from what was saved under other spellings of
 * the same shop, by the same vote. It fills the form so the person need not type the name again, and it is marked: a
 * name earns one tap only under the exact text it was saved for, so a reader of the shop that was given another name
 * on purpose is never added under this one without a look.
 *
 * Only when the other spellings do not disagree: they were all saved under one name, or one name is settled among
 * them. A shop saved as lunch once and as dinner once has no name to lend, and a guess between the two would put a
 * wrong name where the bank's own text stood.
 */
function fromOtherSpellings(
  rows: readonly MerchantRow[],
  amountCents: number | null,
) {
  const found = merchantDescription(rows, amountCents)
  const oneName = new Set(rows.map((row) => foldTitle(row.description))).size === 1
  if (found.description === null || !(oneName || found.settled)) return NO_DESCRIPTION
  return { ...found, settled: false, otherSpelling: true }
}

/** The sign on the push's amount: on the number the template learned to read when it reads one, else on its first. */
function signOf(
  slots: readonly StoredSlot[],
  template: TemplateFacts | null,
): Direction | null {
  return signedDirection(slots, learnedAmount(template, slots) === null ? null : (template?.amountSlot ?? null))
}

/**
 * The template's type, else the first guess, unless the push's own sign says the money went the other way: then an
 * expense for a minus and income for a plus. A learned type that agrees with the sign stays (an investment is money out).
 */
function typeOf(
  template: TemplateFacts | null,
  firstGuess: SuggestedType | null,
  sign: Direction | null,
): SuggestedType | null {
  const type = learnedType(template) ?? firstGuess
  if (sign === null || paymentDirection(type) === sign) return type
  return sign === 'out' ? 'expense' : 'income'
}

/**
 * The direction the joined pushes state, when the push behind the recommendation states none. Each states its sign,
 * else its wording's learned type, so a sign outranks the wording here as it does for the push itself. Only a direction
 * every joined push that states one agrees on counts: pushes that disagree leave it unknown rather than pick a side.
 *
 * A learned type is read only while the recommendation's own wording is new (`withLearned`), which keeps the card from
 * one tap. One save teaches a wording without a sign its type, so it is a weaker cue than a sign: money sent with no
 * sign, joined by the same amount received in a wording once saved as income, is filled as income, and the person
 * must look at it before it is added. A wording already accepted that taught no type is left to its first guess.
 */
function joinedDirection(
  joined: readonly JoinedPush[],
  withLearned: boolean,
): Direction | null {
  const stated = new Set(
    joined.flatMap((p) => {
      const learned = withLearned ? paymentDirection(learnedType(p.template)) : null
      const direction = signOf(p.slots, p.template) ?? learned
      return direction === null ? [] : [direction]
    }),
  )
  return stated.size === 1 ? ([...stated][0] ?? null) : null
}

/**
 * The type of a push that states no direction of its own: the first guess, unless a joined push says the money went
 * the other way. Only the direction carries over: a joined push's wording (a balance alert, say) is about every
 * movement of the account, so its type says which way money went and nothing about what kind of payment this was.
 */
function filledType(
  firstGuess: SuggestedType | null,
  joined: Direction | null,
): SuggestedType | null {
  if (joined === null || paymentDirection(firstGuess) === joined) return firstGuess
  return joined === 'out' ? 'expense' : 'income'
}

function reasonsOf(
  template: TemplateFacts | null,
  learned: number | null,
  firstReading: number | null,
): SuggestionReason[] {
  const reasons: SuggestionReason[] = []
  if (template === null || template.accepts === 0) reasons.push('new-shape')
  if (learned !== null && learned !== firstReading) reasons.push('amount-relearned')
  return reasons
}
