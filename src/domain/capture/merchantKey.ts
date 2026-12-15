import { foldTitle, trimSentenceMarks } from './text'

/**
 * The words of a text that name a merchant: those with no digit, since a word that holds one is usually a store or
 * terminal number ("CAFE EXAMPLE 0042"). When that leaves nothing the digit is part of the name ("9FLOWERS"), or a
 * terminal's code is all the bank wrote, and the words that also have a letter are kept. None for numbers alone.
 */
function nameWords(text: string): string[] {
  const words = text.split(' ').filter((word) => word !== '')
  const plain = words.filter((word) => !/\d/.test(word))
  return plain.length > 0 ? plain : words.filter((word) => /\p{L}/u.test(word))
}

/**
 * A merchant's name as a bank writes it and as a person types it, made comparable: accents and case folded, less its
 * store and terminal numbers (`nameWords`). Empty when nothing is left, which matches nothing. What a person saved is
 * stored under this key, so a change here must give every text that has one the same key.
 */
export function merchantKey(text: string): string {
  return nameWords(foldTitle(text)).join(' ')
}

/**
 * What two merchant keys are compared by: the key without the marks of a sentence (`trimSentenceMarks`). Keys stored
 * before those came off a push's name keep them ("corner kiosk?"), so a key is never looked up by itself. Nothing is
 * stored under this one. The key itself when it is marks alone.
 */
export function comparedKey(key: string): string {
  return trimSentenceMarks(key) || key
}

/**
 * The merchant as the bank wrote it, less its store and terminal numbers (`nameWords`), for a merchant the person has
 * not typed before. The bank's own text when nothing else is left.
 */
export function bankMerchantName(text: string): string {
  return nameWords(text).join(' ') || text
}
