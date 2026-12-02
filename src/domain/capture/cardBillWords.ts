/**
 * The words of a card's name and of a bank's text that can say which card a payment is the bill of (`cardBill.ts`,
 * the name route).
 */
import { foldTitle } from './text'

/** The fewest letters a word needs to point at a card. */
const MIN_WORD = 3

/**
 * Words a card's name or a bank's text carry without saying which card: what kind of card, the network, a company
 * suffix, little words, and the words of a payment itself. Folded, as the words compared with them are.
 */
const FILLER: ReadonlySet<string> = new Set([
  'card',
  'cards',
  'tarjeta',
  'tarjetas',
  'credit',
  'debit',
  'credito',
  'debito',
  'visa',
  'mastercard',
  'amex',
  'bank',
  'banco',
  'sa',
  'sl',
  'slu',
  'de',
  'del',
  'la',
  'el',
  'the',
  'and',
  'y',
  'en',
  'con',
  'pay',
  'pago',
  'recibo',
  'cuenta',
])

/** A text's words, folded for case and accents and split on anything that is not a letter or a digit. */
function wordsOf(text: string): string[] {
  return foldTitle(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w !== '')
}

/**
 * The words of a text that can point at one card: at least three letters, no digit, not filler, and not in the name of
 * any of the person's current accounts. The last rule drops a bank's name that both a current account and a card carry,
 * since it can never point at the card alone.
 */
export function countingWords(
  text: string,
  accountWords: ReadonlySet<string>,
): Set<string> {
  return new Set(
    wordsOf(text).filter(
      (w) => [...w].length >= MIN_WORD && !/\p{N}/u.test(w) && !FILLER.has(w) && !accountWords.has(w),
    ),
  )
}

/** Every word of the current accounts' names, folded, for `countingWords`. */
export function accountNameWords(names: readonly string[]): Set<string> {
  return new Set(names.flatMap(wordsOf))
}
