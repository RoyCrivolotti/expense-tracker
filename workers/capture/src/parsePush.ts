import {
  MAX_APP_NAME_LENGTH,
  MAX_BUNDLE_LENGTH,
  isSourceWord,
  sourceWordOf,
  sourceWordOfBundle,
  type RawPush,
} from '#src/domain/capture/index.ts'
import { MAX_BODY_TEXT_LENGTH, MAX_DATE_LENGTH, MAX_TITLE_LENGTH } from './limits'

/**
 * The push in a request body, or null when it is not JSON or any field is missing, not text or too long. Only these
 * six fields are read. Anything else the phone sends is ignored and never stored.
 *
 * The source is the `source` word when the body has a valid one, so a shortcut set up with a typed word keeps the
 * identity its payments and cards are filed under. Otherwise it is the notification's App name, `app`, folded into a
 * word (`sourceWordOf`), which is what a shortcut sends without anything typed by hand. iOS can give an empty name for
 * an app, so its identifier, `bundle`, stands in when the name makes no word, and never beside one that does.
 */
export function parsePush(text: string): RawPush | null {
  const sent = objectIn(text)
  if (!sent) return null
  const { source, app, bundle, title, body, date } = sent
  const word = isSourceWord(source) ? source : (wordOfName(app) ?? wordOfBundle(bundle))
  if (word === null) return null
  if (!isText(title, MAX_TITLE_LENGTH) || !isText(body, MAX_BODY_TEXT_LENGTH) || !isText(date, MAX_DATE_LENGTH))
    return null
  return { source: word, title, body, date }
}

/**
 * Whether the body is the hello a shortcut sends once it has been given its key: `{ "hello": true }`. One that holds any
 * field of a push is a payment somebody meant to send, so when it cannot be read it is counted as that and not answered
 * as a hello, which would tell the phone that all is well.
 */
export function isHello(text: string): boolean {
  const sent = objectIn(text)
  return sent?.hello === true && !PUSH_FIELDS.some((field) => field in sent)
}

const PUSH_FIELDS = ['source', 'app', 'bundle', 'title', 'body', 'date'] as const

function objectIn(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

const wordOfName = (app: unknown) => (isText(app, MAX_APP_NAME_LENGTH) ? sourceWordOf(app) : null)
const wordOfBundle = (bundle: unknown) => (isText(bundle, MAX_BUNDLE_LENGTH) ? sourceWordOfBundle(bundle) : null)

function isText(
  value: unknown,
  max: number,
): value is string {
  return typeof value === 'string' && value.length <= max
}
