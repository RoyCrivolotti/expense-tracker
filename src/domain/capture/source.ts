/**
 * A source is a free label for one phone automation, usually one per bank app. It is stored as a column value and
 * echoed on the status screen, so the rule is narrow: lowercase ASCII letters, digits and hyphens, 1 to 32 characters,
 * starting with a letter or digit. That is enough for any bank's name, and it cannot hold a space, a path, a quote, a
 * control character or anything that renders as another word than the one sent. `$` without the `m` flag matches only
 * at the true end of the text, so a trailing newline is refused too.
 */
const SOURCE_WORD = /^[a-z0-9][a-z0-9-]{0,31}$/

/**
 * The word the counters file a person's unreadable requests under. No push can be counted under it, since a source
 * word never starts with a hyphen, and it is not one of the person's sources.
 */
export const MALFORMED_SOURCE = '-'

/**
 * How many different sources one person may ever have counted. A label that is free would otherwise let a leaked key
 * fill the counter table one row per invented word. Eight is a few banks per household with room to spare. Raising it
 * is a one-line change here.
 */
export const MAX_SOURCES_PER_OWNER = 8

export function isSourceWord(value: unknown): value is string {
  return typeof value === 'string' && SOURCE_WORD.test(value)
}

/** Longest App name a push may carry. Bank app names are a word or two. */
export const MAX_APP_NAME_LENGTH = 64

/**
 * The source word for a bank app's name as the phone gives it ("SampleCards", "Bank 24 Online"): lowercased, accents
 * dropped, every run of other characters a hyphen, no hyphen at either end, at most 32 characters. Null when nothing
 * of the name is left, so a name of symbols alone gives no word rather than a made-up one.
 */
export function sourceWordOf(app: string): string | null {
  const word = cut(folded(app), 32)
  return isSourceWord(word) ? word : null
}

const folded = (name: string): string =>
  name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

const cut = (
  word: string,
  length: number,
): string => word.slice(0, length).replace(/-+$/, '')

/** Longest bundle identifier Apple accepts. */
export const MAX_BUNDLE_LENGTH = 155

/**
 * The source word for a bank app known only by its bundle identifier ("com.example.cards" is `com-example-cards`),
 * which a phone can give for an app whose name arrives empty. One whose word would be over 32 characters keeps its
 * first 24, which name the bank, and ends in a mark of the whole identifier: two banks can share an ending and two apps
 * of one bank a beginning, and under one word a wording muted for one would drop the other's payments.
 *
 * This rule is final. Payments, muted wordings and card links are stored under the word it gives, so any change to it,
 * the mark included, files a person's next payments under a new one and leaves the old behind.
 */
export function sourceWordOfBundle(bundle: string): string | null {
  const word = folded(bundle)
  return sourceWordOf(word.length > 32 ? `${cut(word, 24)}-${markOf(bundle.toLowerCase())}` : word)
}

/** Seven letters and digits that stand for the whole text: its 32-bit FNV-1a hash. It keeps words apart, not secrets. */
function markOf(text: string): string {
  let hash = 0x811c9dc5
  for (const byte of new TextEncoder().encode(text)) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0
  return hash.toString(36).padStart(7, '0')
}
