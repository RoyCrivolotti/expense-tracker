import { foldTitle, trimSentenceMarks } from './text'

/**
 * A merchant's name as a bank writes it and as a person types it, made comparable: accents and case folded, and the
 * words that hold a digit dropped, since those are store and terminal numbers ("CAFE EXAMPLE 0042"). Empty when
 * nothing is left, which matches nothing.
 */
export function merchantKey(text: string): string {
  return foldTitle(text)
    .split(' ')
    .filter((word) => word !== '' && !/\d/.test(word))
    .join(' ')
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
 * The merchant as the bank wrote it, less the words that hold a digit (store and terminal numbers), for a merchant the
 * person has not typed before. The bank's own text when nothing else is left.
 */
export function bankMerchantName(text: string): string {
  const words = text.split(' ').filter((word) => word !== '' && !/\d/.test(word))
  return words.length > 0 ? words.join(' ') : text
}
